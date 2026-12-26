import { mapKeys, extraLayers, reading, type Reading } from './products'
import type { Run, Pair } from './model'
import { checkRun, cantons } from './model'
export type Frame = {
  state: Uint8Array
  temp: Float32Array
  prob: Float32Array
  count: Uint16Array
  extra?: Record<string, Float32Array>
  flags?: Uint8Array
}
type Label = { get: (i: number) => string }
export type Network = {
  size: number
  x: Float32Array
  y: Float32Array
  endX: Float32Array
  endY: Float32Array
  alt: Float32Array
  length: Float32Array
  zone: Uint8Array
  flags: Uint8Array
  road: Label
  name: Label
  paths?: Pair[][]
}
export const zoneCodes = Object.keys(cantons)
export type Source = {
  run: Run
  net: Network
  frame: (t: number) => Promise<Frame>
  layers: number[]
  series?: (i: number) => Promise<Reading[]>
  base?: string
}
export function blank(n: number): Frame {
  return {
    state: new Uint8Array(n),
    temp: new Float32Array(n).fill(NaN),
    prob: new Float32Array(n).fill(NaN),
    count: new Uint16Array(n),
  }
}
function network(size: number): Network {
  const text = () => {
    const values: string[] = []
    return { get: (i: number) => values[i], set: (i: number, v: string) => (values[i] = v) }
  }
  return {
    size,
    x: new Float32Array(size),
    y: new Float32Array(size),
    endX: new Float32Array(size),
    endY: new Float32Array(size),
    alt: new Float32Array(size),
    length: new Float32Array(size),
    zone: new Uint8Array(size),
    flags: new Uint8Array(size),
    name: text(),
    road: text(),
    paths: [],
  }
}
type Section = [string, string, string, number, number, Pair[], boolean]
function add(net: Network, i: number, [road, name, zone, h, length, path, mask]: Section) {
  if (
    !road ||
    !name ||
    !zoneCodes.includes(zone) ||
    !path.length ||
    path.some(
      (p) =>
        !Array.isArray(p) ||
        !Number.isFinite(p[0]) ||
        !Number.isFinite(p[1]) ||
        Math.abs(p[0]) > 180 ||
        Math.abs(p[1]) > 85,
    )
  )
    throw Error('Invalid road, canton or longitude/latitude at feature ' + (i + 1))
  ;(net.road as Map<number, string>).set(i, road)
  ;(net.name as Map<number, string>).set(i, name)
  net.paths!.push(path)
  ;[net.x[i], net.y[i]] = path[0]
  ;[net.endX[i], net.endY[i]] = path.at(-1)!
  net.length[i] = length
  net.alt[i] = h
  net.zone[i] = zoneCodes.indexOf(zone)
  net.flags[i] = Number(mask)
}
export async function read(url: string) {
  const r = await fetch(url)
  if (!r.ok)
    throw Error('Could not load ' + new URL(url, location.href).pathname + ' (' + r.status + ')')
  return r
}
const cycles = ['2026-01-12T00:00:00Z', '2026-01-12T00:00:00Z', '2026-01-12T06:00:00Z']
export const demoRuns = cycles.map((cycle, i): Run => ({
  model: ['ICON-CH1-EPS', 'ICON-CH2-EPS', 'KENDA-CH1'][i],
  cycle,
  id: 'demo' + i,
  network: 'Illustrative motorway and pass selection',
  source: 'Simulated conditions · swissTLMRegio 2026 · approximate route labels and terrain heights',
  analysis: i === 2,
  statistic: 'Simulated surface temperature',
  times: Array.from({ length: [24, 48, 7][i] }, (_, k) =>
    new Date(Date.parse(cycles[0]) + 3600000 * k).toISOString(),
  ),
}))
export async function demo(run: Run): Promise<Source> {
  const r = await read('/motorways.bin')
  const rows: Section[] = await new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).json()
  const net = network(rows.length)
  rows.forEach((row, i) => add(net, i, row))
  return {
    net,
    run,
    layers: [0, 1, 2],
    frame: async (t) => {
      const f = blank(net.size)
      for (let i = 0; i < net.size; i++) {
        if (net.flags[i]) continue
        const x = net.x[i],
          y = net.y[i],
          h = net.alt[i],
          d = run.id === 'demo1' ? 0.9 : run.analysis ? -0.4 : 0
        const phase = Math.sin(x * 7 + y * 4 - t * 0.26) + Math.cos(y * 12 - x * 4 + t * 0.22)
        const temp =
          2.95 + 3.6 * (1 - Math.cos(((t - 5) * Math.PI) / 12)) - (h - 480) * 0.0067 + phase * 0.85 + d
        f.temp[i] = temp
        f.prob[i] = Math.max(0, Math.min(0.99, (1.55 - temp) * 0.15 + 0.08 * phase))
        f.state[i] =
          temp < -0.5 ? (phase < 0.25 ? 8 : 5) : temp < 0.9 ? 6 : phase > 0.84 || temp < 1.5 ? 3 : 1
      }
      return f
    },
  }
}
type GeoProps = {
  road: string
  name: string
  canton: string
  elevation?: number
  supported?: boolean
  state: (number | null)[]
  temperature?: (number | null)[]
  iceProbability?: (number | null)[]
}
type Geo = {
  properties: Run
  features: { properties: GeoProps; geometry: { type: string; coordinates: Pair | Pair[] } }[]
  type: string
}
export async function standalone(file: File): Promise<Source> {
  if (/\.(geo)?parquet$/i.test(file.name)) return (await import('./parquet')).parquet(file)
  if (file.size > 50e6) throw Error('For files over 50 MB, use the Arrow publisher.')
  const data: Geo = JSON.parse(await file.text())
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length)
    throw Error('Expected a non-empty StradaCast GeoJSON FeatureCollection.')
  const run = {
    ...data.properties,
    frames: undefined,
    id: 'local',
    network: file.name,
    source: data.properties?.source || 'Local file',
  }
  checkRun(run)
  if (data.features.length * run.times.length > 8e6)
    throw Error('Use the Arrow publisher for this number of samples and times.')
  const net = network(data.features.length),
    frames = run.times.map(() => blank(net.size)),
    layers = new Set([0])
  data.features.forEach(({ properties: p, geometry: g }, i) => {
    const error = () => {
      throw Error('Invalid values or time series at feature ' + (i + 1))
    }
    if (
      !p ||
      typeof p.name !== 'string' ||
      typeof p.road !== 'string' ||
      !['Point', 'LineString'].includes(g?.type) ||
      !Array.isArray(p.state)
    )
      error()
    const path = (g.type === 'Point' ? [g.coordinates] : g.coordinates) as Pair[]
    if (g.type === 'LineString' && path.length < 2) error()
    let m = 0
    for (let j = 1; j < path.length; j++)
      m +=
        111195 *
        Math.hypot(
          (path[j][0] - path[j - 1][0]) * Math.cos((path[j][1] * Math.PI) / 180),
          path[j][1] - path[j - 1][1],
        )
    add(net, i, [p.road, p.name, p.canton ?? '–', p.elevation ?? NaN, m, path, p.supported === false])
    for (const a of [p.state, p.temperature, p.iceProbability])
      if (a !== undefined && (!Array.isArray(a) || a.length !== frames.length)) error()
    frames.forEach((f, k) => {
      if (net.flags[i]) return
      const s = p.state[k] ?? 0,
        v = p.temperature?.[k],
        q = p.iceProbability?.[k]
      if (!Number.isInteger(s) || s < 0 || s > 9) error()
      f.state[i] = s
      if (v != null) {
        if (!Number.isFinite(v)) error()
        f.temp[i] = v
        layers.add(1)
      }
      if (q != null) {
        if (!Number.isFinite(q) || q < 0 || q > 1) error()
        f.prob[i] = q
        layers.add(2)
      }
    })
  })
  return { run, net, frame: async (t) => frames[t], layers: [...layers] }
}
export async function arrowSource(run: Run, base: string, previous?: Source): Promise<Source> {
  checkRun(run)
  const { tableFromIPC } = await import('apache-arrow')
  async function table(path: string) {
    const res = await read(new URL(path, base).href)
    const bytes = await new Response(
      res.body!.pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer()
    return tableFromIPC(new Uint8Array(bytes))
  }
  const net =
    previous?.base === base && previous?.run.network === run.network && previous.run.frames
      ? previous.net
      : await (async () => {
          const t = await table(run.network)
          const col = (key: string) => t.getChild(key)!.toArray()
          if (!t.numRows) throw Error('Empty Arrow network')
          return {
            size: t.numRows,
            x: col('x'),
            y: col('y'),
            endX: col('endX'),
            endY: col('endY'),
            alt: col('alt'),
            length: col('length'),
            zone: col('zone'),
            flags: col('flags'),
            road: t.getChild('road')!,
            name: t.getChild('name')!,
          } as Network
        })()
  return {
    net,
    run,
    base,
    layers: [0, 1, 2, ...extraLayers(run)],
    series: async (i) => {
      if (!run.strips || !run.blockSize) return []
      const a = await table(run.strips[Math.floor(i / run.blockSize)])
      if (a.schema.metadata.get('run') !== run.id) throw Error('Forecast series mismatch')
      const start = (i % run.blockSize) * run.times.length
      return run.times.map((_, k) => ({
        extra: reading(run.products ?? [], (key) => a.getChild(key)!.get(start + k)),
        count: a.getChild('count')?.get(start + k),
        state: a.getChild('state')!.get(start + k),
        temp: a.getChild('temp')!.get(start + k),
        prob: a.getChild('prob')!.get(start + k),
      }))
    },
    frame: async (t) => {
      const a = await table(run.frames![t])
      if (
        a.numRows !== net.size ||
        a.schema.metadata.get('network') !== run.network ||
        a.schema.metadata.get('valid') !== run.times[t] ||
        a.schema.metadata.get('run') !== run.id
      )
        throw Error('Forecast and network metadata disagree.')
      const col = (key: string) => a.getChild(key)!.toArray()
      return {
        extra: Object.fromEntries(
          (run.products ?? []).filter((key) => mapKeys.includes(key)).map((key) => [key, col(key)]),
        ),
        state: col('state'),
        temp: col('temp'),
        prob: col('prob'),
        count: col('count'),
        flags: col('flags'),
      }
    },
  }
}
