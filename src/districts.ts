import { feature, neighbors, merge } from 'topojson-client'
import type { Polygon, MultiPolygon, Topology, GeometryCollection } from 'topojson-specification'
import type { FeatureCollection, Position } from 'geojson'
import Flatbush from 'flatbush'
import geometry from './regions.json' with { type: 'json' }
import type { Network } from './data'
import { severity } from './products'

const sets = geometry as unknown as Record<string, Topology>
const topology = sets.regions
const regions = (topology.objects.regions as GeometryCollection).geometries as (Polygon | MultiPolygon)[]
function areas(zone: string) {
  const topo = sets[zone] ?? topology
  const shapes = (topo.objects.regions as GeometryCollection).geometries as (Polygon | MultiPolygon)[]
  const byId = new Map(regions.map((r, i) => [r.id, i]))
  const local = regions.map((r) => shapes.find((s) => s.id === r.id))
  const adjacent = regions.map(() => [] as number[])
  neighbors(shapes).forEach((list, i) => {
    adjacent[byId.get(shapes[i].id)!] = list.map((j) => byId.get(shapes[j].id)!)
  })
  return { topo, local, adjacent }
}
const polygons = regions.flatMap((region, i) => {
  const shape = feature(topology, region as Polygon).geometry as GeoJSON.Polygon | GeoJSON.MultiPolygon
  return (shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates).map((rings) => ({
    i,
    rings,
  }))
})
const index = new Flatbush(polygons.length)
for (const { rings } of polygons) {
  const x = rings[0].map((p) => p[0]),
    y = rings[0].map((p) => p[1])
  index.add(Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y))
}
index.finish()
function contains(ring: Position[], x: number, y: number) {
  let inside = false
  for (let j = 1; j < ring.length; j++) {
    const a = ring[j - 1],
      b = ring[j]
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
      inside = !inside
  }
  return inside
}
const assignments = new WeakMap<Network, Int16Array>()
export function assign(net: Network) {
  const cached = assignments.get(net)
  if (cached) return cached
  const codes = new Int16Array(net.size).fill(-1)
  for (let i = 0; i < net.size; i++) {
    const path = net.paths?.[i],
      mid = path && path.length > 2 ? path[Math.floor(path.length / 2)] : null
    const x = mid ? mid[0] : (net.x[i] + net.endX[i]) / 2,
      y = mid ? mid[1] : (net.y[i] + net.endY[i]) / 2
    for (const j of index.search(x, y, x, y)) {
      const { rings, i: code } = polygons[j]
      if (contains(rings[0], x, y) && !rings.slice(1).some((r) => contains(r, x, y))) {
        codes[i] = code
        break
      }
    }
  }
  assignments.set(net, codes)
  return codes
}
export type Area = {
  id: number
  names: string[]
  codes: number[]
  bin: number
  amounts: number[]
  total: number
  sample: number
}
export type Districts = { map: FeatureCollection; groups: Area[]; outside: number; covered: number }

export function summarize(
  net: Network,
  ids: Uint32Array,
  active: Uint8Array,
  points: boolean,
  layer: number,
  combine: boolean,
  zone: string,
): Districts {
  const { topo, local, adjacent } = areas(zone)
  const codes = assign(net)
  const amounts = regions.map(() => Array<number>(10).fill(0)),
    samples = regions.map(() => Array<number>(10).fill(-1))
  let outside = 0
  for (const i of ids) {
    const r = codes[i],
      bin = active[i] - 1,
      value = points ? 1 : net.length[i] / 1000
    if (r < 0 || !local[r]) {
      outside += value
      continue
    }
    amounts[r][bin] += value
    if (samples[r][bin] === -1) samples[r][bin] = i
  }
  // Keep a localized winter condition visible even where most roads are dry.
  // Within the winter subset rank by extent, resolving ties by display priority.
  const totals = amounts.map((a) => a.reduce((x, y) => x + y, 0))
  const classes = amounts.map((a) => {
    const winter = layer === 0 && a.slice(5).some((x) => x > 0)
    let best = 0
    for (let b = winter ? 5 : 1; b < a.length; b++) {
      if (a[b] && (!best || a[b] > a[best] || (a[b] === a[best] && severity[b] > severity[best])))
        best = b
    }
    return best
  })
  const extent = classes.map((b, i) => {
    const share = amounts[i][b] / totals[i]
    return share < 0.1 ? 0 : share < 0.5 ? 1 : 2
  })
  const done = new Set<number>(),
    groups: Area[] = [],
    map: FeatureCollection = { type: 'FeatureCollection', features: [] }
  for (let i = 0; i < regions.length; i++) {
    if (done.has(i) || !totals[i]) continue
    const group = [i],
      bin = classes[i]
    done.add(i)
    if (combine && bin)
      for (const j of group)
        for (const other of adjacent[j]) {
          if (!done.has(other) && classes[other] === bin && extent[other] === extent[i]) {
            done.add(other)
            group.push(other)
          }
        }
    const id = Number(regions[i].id)
    group.sort((a, b) => totals[b] - totals[a])
    const parts = group.map((j) => regions[j])
    const sums = amounts[i].map((_, b) => group.reduce((s, j) => s + amounts[j][b], 0))
    groups.push({
      id,
      names: parts.map((g) => (g.properties as { name: string }).name),
      codes: parts.map((g) => Number(g.id)),
      bin,
      amounts: sums,
      total: sums.reduce((a, b) => a + b, 0),
      sample: samples[group[0]][bin],
    })
    map.features.push({
      type: 'Feature',
      id,
      properties: { b: bin, alpha: [0.26, 0.48, 0.7][extent[i]] },
      geometry: merge(
        topo,
        group.map((j) => local[j]!),
      ),
    })
  }
  const rank = (b: number) => (!b ? -1 : layer === 0 ? severity[b] : layer === 1 ? 6 - b : b)
  groups.sort((a, b) => rank(b.bin) - rank(a.bin) || b.amounts[b.bin] - a.amounts[a.bin])
  return { map, groups, outside, covered: done.size }
}

// Aggregate each endpoint independently so the peak never counts the same
// road twice. Keep zero and unavailable separate and compare exact valid times.
export type Signal = {
  name: string
  first: number
  peak: number
  at: number
  steps: number
  min: number
  max: number
  coverage: number
}
export async function signals(
  net: Network,
  ids: Uint32Array,
  points: boolean,
  codes: number[],
  steps: number[],
  read: (k: number) => Promise<import('./data').Frame>,
  stale: () => boolean,
) {
  const wanted = new Set(codes)
  const region = assign(net),
    subset = ids.filter((i) => wanted.has(Number(regions[region[i]]?.id)))
  const measures = [
    'prob',
    'has_frost',
    'has_snow',
    'wet_subzero',
    'refreezing',
    'deposition',
    'freezing_rain_contact',
    'snow_accumulation',
  ]
  const results = new Map<string, Signal>()
  for (const [index, k] of steps.entries()) {
    if (stale()) throw Error('Window changed')
    const f = await read(k)
    for (const name of measures) {
      const values = name === 'prob' ? f.prob : f.extra?.[name]
      if (!values) continue
      let km = 0,
        coverage = 0,
        min = Infinity,
        max = -Infinity
      for (const i of subset) {
        const fraction = values[i],
          weight = points ? 1 : net.length[i] / 1000
        if (!Number.isFinite(fraction) || net.flags[i] & 1) continue
        coverage += weight
        if (fraction > 0) {
          km += weight * fraction
          if (Number.isFinite(net.alt[i])) {
            min = Math.min(min, net.alt[i])
            max = Math.max(max, net.alt[i])
          }
        }
      }
      if (!coverage) continue
      let item = results.get(name)
      if (!item) {
        item = { name, first: -1, peak: 0, at: index, steps: 0, min: Infinity, max: -Infinity, coverage }
        results.set(name, item)
      }
      if (km) {
        if (item.first < 0) item.first = index
        item.steps++
        if (km > item.peak) Object.assign(item, { peak: km, at: index, coverage, min, max })
      }
    }
  }
  return [...results.values()].sort((a, b) => b.peak - a.peak)
}
