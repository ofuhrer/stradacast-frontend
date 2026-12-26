import {
  type ColumnData,
  asyncBufferFromBlob,
  parquetMetadataAsync,
  parquetRead,
  parquetReadObjects,
  parquetSchema,
} from 'hyparquet'
import { compressors } from 'hyparquet-compressors'
import { checkRun, type Pair, type Run } from './model'
import { mapKeys, extraLayers, reading } from './products'
import { blank, zoneCodes, type Network, type Source } from './data'

// GeoParquet WKB. Read doubles from each byte view, without GeoJSON serialization.
function path(bytes: Uint8Array, project: (p: Pair) => Pair) {
  if (!bytes) throw Error('Missing geometry in GeoParquet.')
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const le = d.getUint8(0) === 1,
    format = d.getUint32(1, le),
    type = (format & 0xffff) % 1000
  if (type !== 1 && type !== 2) throw Error('Expected WKB Point or LineString.')
  const points = type === 1 ? 1 : d.getUint32(5, le)
  const offset = type === 1 ? 5 : 9
  const stride = (bytes.length - offset) / points
  if (!points || ![16, 24, 32].includes(stride)) throw Error('Invalid WKB dimensions.')
  const line: Pair[] = []
  for (let i = offset; i < bytes.length; i += stride) {
    const p = project([d.getFloat64(i, le), d.getFloat64(i + 8, le)])
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 85)
      throw Error('Invalid geometry coordinates.')
    line.push(p)
  }
  return line
}
export async function parquet(fileBlob: File): Promise<Source> {
  const file = asyncBufferFromBlob(fileBlob)
  const metadata = await parquetMetadataAsync(file)
  const meta = (key: string) =>
    JSON.parse(metadata.key_value_metadata?.find((m) => m.key === key)?.value || 'null')
  const geo = meta('geo'),
    g = geo?.primary_column
  const spec = geo?.columns?.[g]
  if (!spec || spec.encoding !== 'WKB') throw Error('GeoParquet requires WKB geometry and geo metadata.')
  const crs = spec.crs === undefined ? 'CRS84' : String(spec.crs?.id?.code)
  let project = (p: Pair) => p
  if (crs === '2056') {
    const { default: proj4 } = await import('proj4')
    const lv95 = proj4(
      '+proj=somerc +lat_0=46.95240555555556 +lon_0=7.439583333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs',
      'EPSG:4326',
    )
    project = (p) => lv95.forward(p)
  } else if (crs !== '4326' && crs !== 'CRS84') throw Error('Use CRS84, EPSG:4326 or EPSG:2056.')
  const fields = new Set(parquetSchema(metadata).children.map((c) => c.element.name))
  if (!fields.has('state'))
    throw Error('Geometry only. Join a road forecast using tools/publish.py or supply a state column.')
  const run: Run = {
    ...meta('stradacast'),
    frames: undefined,
    network: fileBlob.name,
    id: 'local-parquet',
  }
  checkRun(run)
  const size = Number(metadata.num_rows)
  if (!size) throw Error('Empty GeoParquet.')
  const names: string[] = [],
    roads: string[] = []
  const net: Network = {
    size,
    x: new Float32Array(size),
    y: new Float32Array(size),
    endX: new Float32Array(size),
    endY: new Float32Array(size),
    length: new Float32Array(size),
    flags: new Uint8Array(size),
    alt: new Float32Array(size).fill(NaN),
    zone: new Uint8Array(size).fill(zoneCodes.indexOf('–')),
    road: { get: (i) => roads[i] || String(i) },
    name: { get: (i) => names[i] || roads[i] || 'Sample ' + i },
  }
  // Store extra vertices only for curved lines. Two-point segments use typed columns.
  const columns = [g, 'road', 'name', 'canton', 'elevation', 'supported', 'flags', 'length_m'].filter(
    (k) => fields.has(k),
  )
  // Limit live decoding to a few row groups. Hyparquet calls onChunk from a
  // detached promise, so surface validation failures on the awaited read.
  async function readColumns(columns: string[], onChunk: (v: ColumnData) => void) {
    let failure: unknown
    let rowStart = 0,
      rowEnd = 0
    for (const group of metadata.row_groups) {
      rowEnd += Number(group.num_rows)
      if (rowEnd - rowStart < 120000 && rowEnd < size) continue
      await parquetRead({
        file,
        metadata,
        compressors,
        columns,
        rowStart,
        rowEnd,
        parsers: { geometryFromBytes: (v) => v, geographyFromBytes: (v) => v },
        onChunk(chunk) {
          if (!failure)
            try {
              onChunk(chunk)
            } catch (e) {
              failure = e
            }
        },
      })
      if (failure) throw failure
      rowStart = rowEnd
    }
  }
  await readColumns(columns, ({ columnName: key, columnData: values, rowStart }) => {
    for (let j = 0; j < values.length; j++) {
      const v = values[j],
        i = rowStart + j
      if (key === g) {
        const line = path(v, project)
        ;[net.x[i], net.y[i]] = line[0]
        ;[net.endX[i], net.endY[i]] = line.at(-1)!
        if (line.length > 2) {
          net.paths ??= []
          net.paths[i] = line
        }
        let m = 0
        for (let k = 1; k < line.length; k++)
          m +=
            111195 *
            Math.hypot(
              (line[k][0] - line[k - 1][0]) * Math.cos((line[k][1] * Math.PI) / 180),
              line[k][1] - line[k - 1][1],
            )
        if (!fields.has('length_m')) net.length[i] = m
      } else if (key === 'road' && v != null) roads[i] = String(v)
      else if (key === 'name' && v != null) names[i] = String(v)
      else if (key === 'canton' && v != null) {
        if (!zoneCodes.includes(v)) throw Error('Unknown canton ' + v)
        net.zone[i] = zoneCodes.indexOf(v)
      } else if (key === 'elevation' && v != null) net.alt[i] = Number(v)
      else if (key === 'supported' && !v) net.flags[i] |= 1
      else if (key === 'flags') net.flags[i] |= Number(v)
      else if (key === 'length_m') {
        if (!Number.isFinite(Number(v)) || Number(v) < 0) throw Error('Invalid road length.')
        net.length[i] = Number(v)
      }
    }
  })
  const metrics = ['state', 'temperature', 'iceProbability']
  const keys = metrics.filter((k) => fields.has(k))
  if (fields.has('count')) keys.push('count')
  const extra = run.products ?? [],
    spatial = extra.filter((key) => mapKeys.includes(key))
  for (const key of extra) if (!fields.has(key)) throw Error('Missing ' + key)
  // Time 0 uses unsuffixed columns. Fetch later columns lazily, from the same file.
  const column = (k: string, t: number) => (t ? k + '_' + t : k)
  for (let t = 1; t < run.times.length; t++)
    for (const k of [...keys, ...extra])
      if (!fields.has(column(k, t))) throw Error('Missing ' + column(k, t))
  return {
    net,
    run,
    layers: [...keys.filter((k) => k !== 'count').map((k) => metrics.indexOf(k)), ...extraLayers(run)],
    series: async (i) => {
      if (net.flags[i] & 1) return []
      const result = []
      // Only decode the row group containing this sample. Bound the number
      // of simultaneous columns for long, subhourly runs.
      for (let start = 0; start < run.times.length; start += 8) {
        const steps = run.times.slice(start, start + 8).map((_, j) => start + j)
        const columns = steps.flatMap((t) => [...keys, ...extra].map((k) => column(k, t)))
        const [row] = await parquetReadObjects({
          file,
          metadata,
          compressors,
          columns,
          rowStart: i,
          rowEnd: i + 1,
        })
        for (const t of steps) {
          const state = Number(row[column('state', t)] ?? 0)
          const temp = Number(row[column('temperature', t)] ?? NaN)
          const prob = Number(row[column('iceProbability', t)] ?? NaN)
          if (!Number.isInteger(state) || state < 0 || state > 9 || prob > 1 || prob < 0)
            throw Error('Invalid time series')
          result.push({
            state,
            temp,
            prob,
            count: Number(row[column('count', t)] ?? 0),
            extra: reading(extra, (key) => row[column(key, t)]),
          })
        }
      }
      return result
    },
    frame: async (t) => {
      const f = blank(size),
        projected = [...keys, ...spatial],
        cols = projected.map((k) => column(k, t))
      f.extra = Object.fromEntries(spatial.map((key) => [key, new Float32Array(size).fill(NaN)]))
      await readColumns(cols, ({ columnName, columnData, rowStart }) => {
        const key = projected[cols.indexOf(columnName)]
        for (let j = 0; j < columnData.length; j++) {
          const i = rowStart + j
          if (net.flags[i] & 1 || columnData[j] == null) continue
          const v = Number(columnData[j])
          if (
            !Number.isFinite(v) ||
            (key === 'state' && (!Number.isInteger(v) || v < 0 || v > 9)) ||
            (key === 'iceProbability' && (v < 0 || v > 1))
          )
            throw Error('Invalid ' + columnName + ' at row ' + i)
          if (key === 'state') f.state[i] = v
          else if (key === 'temperature') f.temp[i] = v
          else if (key === 'count') f.count[i] = v
          else if (key === 'iceProbability') f.prob[i] = v
          else f.extra![key][i] = v
        }
      })
      return f
    },
  }
}
