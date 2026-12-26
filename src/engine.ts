import Flatbush from 'flatbush'
import { fromGeojsonVt, type Feature } from '@maplibre/vt-pbf'
import { arrowSource, demo, standalone, zoneCodes, type Frame, type Source } from './data'
import type { Box, Filter, Pair, Info, Run, Snapshot } from './model'

const mercX = (x: number) => (180 + x) / 360
const mercY = (y: number) => (1 - Math.asinh(Math.tan((y * Math.PI) / 180)) / Math.PI) / 2
import { cuts } from './model'
import { metric, windowAt, reduceFrames, severity } from './products'
const temperatures = [-5, 0, 2, 5]
const probabilities = new Float32Array([0.1, 0.3, 0.5, 0.8])
function classify(f: Frame, i: number, layer: number) {
  if (layer === 0) return f.state[i]
  const v = metric(f, i, layer)
  if (!Number.isFinite(v)) return 0
  const limits = layer === 1 ? temperatures : layer >= 11 ? cuts[layer - 11] : probabilities
  for (let j = 0; j < limits.length; j++) if (v < limits[j]) return j + 1
  return 5
}

export class Engine {
  src!: Source
  index!: Flatbush
  revision = 0
  private canton = ''
  active!: Uint8Array
  ids!: Uint32Array
  current!: Frame
  layer = 0
  private range?: { first: number; last: number; data: Frame }

  ranked!: Float64Array
  private cache = new Map<number, Frame>()
  async load(run: Run | null, file: File | null, base: string, requested?: number): Promise<Info> {
    const src = file
      ? await standalone(file)
      : base
        ? await arrowSource(run!, base, this.src)
        : await demo(run!)
    const first = src.run.analysis ? src.run.times.length - 1 : (requested ?? 0)
    const firstFrame = await src.frame(first)
    const n = src.net
    if (n !== this.src?.net) {
      const index = new Flatbush(n.size)
      for (let i = 0; i < n.size; i++) {
        let left = Math.min(n.x[i], n.endX[i]),
          right = Math.max(n.x[i], n.endX[i]),
          top = Math.max(n.y[i], n.endY[i]),
          bottom = Math.min(n.y[i], n.endY[i])
        if (n.paths?.[i])
          for (const [x, y] of n.paths[i]) {
            left = Math.min(left, x)
            right = Math.max(right, x)
            top = Math.max(top, y)
            bottom = Math.min(bottom, y)
          }
        index.add(mercX(left), mercY(top), mercX(right), mercY(bottom))
      }
      index.finish()
      this.index = index
    }
    this.revision++
    this.src = src
    this.range = undefined
    this.cache.clear()
    this.cache.set(first, firstFrame)
    const zones = Array.from(new Set(n.zone), (z) => zoneCodes[z]).sort()
    const known = src.run.cantons?.length ? src.run.cantons : zones.filter((z) => z !== '–')
    this.canton = known.length === 1 ? known[0] : ''
    return {
      ...src.run,
      size: n.size,
      layers: src.layers,
      zones,
    }
  }
  private async getFrame(k: number) {
    const source = this.src
    let f = this.cache.get(k)
    if (!f) {
      f = await source.frame(k)
      if (this.src !== source) throw Error('Source changed')
      const size =
        f.state.byteLength +
        f.temp.byteLength +
        f.prob.byteLength +
        f.count.byteLength +
        (f.flags?.byteLength ?? 0) +
        Object.values(f.extra ?? {}).reduce((s, v) => s + v.byteLength, 0)
      const capacity = Math.max(1, Math.min(48, Math.floor(64000000 / size)))
      while (this.cache.size >= capacity) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(k, f)
    }
    return f
  }
  row = (id: number) => {
    const n = this.src.net,
      f = this.current
    const path = n.paths?.[id]
    const point: Pair =
      path && path.length > 2
        ? path[Math.floor(path.length / 2)]
        : [(n.x[id] + n.endX[id]) / 2, (n.y[id] + n.endY[id]) / 2]
    return {
      id,
      point,
      road: n.road.get(id),
      name: n.name.get(id),
      zone: zoneCodes[n.zone[id]],
      alt: n.alt[id],
      length: n.length[id],
      flags: f.flags?.[id] ?? n.flags[id],
      state: f.state[id],
      temp: f.temp[id],
      prob: f.prob[id],
      count: f.count[id],
      metric: metric(f, id, this.layer),
      bin: this.active[id] - 1,
    }
  }
  async select(filter: Filter): Promise<Snapshot> {
    const { index: k, layer, zone, only, roads, sort } = filter,
      n = this.src.net
    const { first, last } = windowAt(this.src.run, k, filter.hours)
    const f =
      this.range?.first === first && this.range.last === last
        ? this.range.data
        : await reduceFrames(first, last, (j) => this.getFrame(j))
    this.range = { first, last, data: f }
    this.layer = layer
    this.current = f
    const counts = Array(10).fill(0),
      lengths = Array(10).fill(0),
      active = new Uint8Array(n.size),
      rank = new Float64Array(n.size)
    const ids = new Uint32Array(n.size),
      wanted = new Set(roads),
      z = zoneCodes.indexOf(zone)
    let size = 0,
      km = 0
    const bounds: Box = [
      [180, 90],
      [-180, -90],
    ]
    for (let i = 0; i < n.size; i++) {
      if ((zone && n.zone[i] !== z) || (wanted.size && !wanted.has(n.road.get(i)))) continue
      const bin = classify(f, i, layer)
      counts[bin]++
      lengths[bin] += n.length[i]
      if (only !== -1 && bin !== only) continue
      active[i] = bin + 1
      ids[size++] = i
      km += n.length[i] / 1000
      const x = n.x[i],
        y = n.y[i]
      bounds[0][0] = Math.min(bounds[0][0], x, n.endX[i])
      bounds[0][1] = Math.min(bounds[0][1], y, n.endY[i])
      bounds[1][0] = Math.max(bounds[1][0], x, n.endX[i])
      bounds[1][1] = Math.max(bounds[1][1], y, n.endY[i])
      if (n.paths?.[i])
        for (const [a, b] of n.paths[i]) {
          bounds[0][0] = Math.min(bounds[0][0], a)
          bounds[0][1] = Math.min(bounds[0][1], b)
          bounds[1][0] = Math.max(bounds[1][0], a)
          bounds[1][1] = Math.max(bounds[1][1], b)
        }
      const temp = Number.isFinite(f.temp[i]) ? f.temp[i] : Infinity,
        prob = Number.isFinite(f.prob[i]) ? f.prob[i] : -1
      rank[i] =
        sort === 'ice'
          ? prob < 0
            ? -Infinity
            : prob
          : sort === 'cold'
            ? -temp
            : severity[f.state[i]] * 1000 + prob * 100 - (temp === Infinity ? 0 : temp)
    }
    this.active = active
    this.ids = ids.subarray(0, size)
    this.ranked = rank
    this.sorted = false
    const candidates = new Map<string, number>()
    let min = -Infinity
    for (const i of this.ids) {
      if (rank[i] <= min || n.flags[i] & 1 || (!f.state[i] && isNaN(f.temp[i]) && isNaN(f.prob[i])))
        continue
      const key = n.name.get(i),
        prev = candidates.get(key)
      if (prev == null || rank[i] > rank[prev]) candidates.set(key, i)
      if (candidates.size > 4) {
        const sorted = [...candidates].sort((a, b) => rank[b[1]] - rank[a[1]])
        candidates.delete(sorted[4][0])
        min = rank[sorted[3][1]]
      }
    }
    const priority = [...candidates.values()].sort((a, b) => rank[b] - rank[a]).map(this.row)
    const points = lengths.every((v) => !v) || n.length.includes(0)
    return {
      districts: filter.regional
        ? (await import('./districts')).summarize(
            n,
            this.ids,
            active,
            points,
            layer,
            filter.combine,
            zone || this.canton,
          )
        : undefined,
      revision: ++this.revision,
      bounds,
      counts: points ? counts : lengths,
      points,
      size,
      km,
      priority,
    }
  }
  private sorted = false
  page(offset: number, query: string) {
    if (!this.sorted) {
      const rank = this.ranked
      this.ids.sort((a, b) => rank[b] - rank[a])
      this.sorted = true
    }
    const q = query.trim().toLowerCase(),
      n = this.src.net
    const ids = q
      ? this.ids.filter((i) =>
          (n.road.get(i) + ' ' + n.name.get(i) + ' ' + zoneCodes[n.zone[i]]).toLowerCase().includes(q),
        )
      : this.ids
    return { rows: Array.from(ids.subarray(offset, offset + 50), this.row), count: ids.length }
  }
  roads(q: string) {
    const n = this.src.net
    const list = new Set<string>()
    for (let i = 0; i < n.size; i++) {
      const r = n.road.get(i)
      if (
        !q ||
        r.toLowerCase().includes(q.toLowerCase()) ||
        n.name.get(i).toLowerCase().includes(q.toLowerCase())
      )
        list.add(r)
      if (list.size === 100) break
    }
    return Array.from(list).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  }
  detail(id: number) {
    if (!this.active[id]) return null
    return this.row(id)
  }
  async hazards(revision: number, codes: number[], points: boolean, comparison?: Run) {
    const src = this.src,
      range = this.range!,
      ids = this.ids
    if (this.revision !== revision) throw Error('Window changed')
    const times = src.run.times.slice(range.first, range.last + 1)
    if (
      comparison &&
      (!src.base ||
        !comparison.networkVersion ||
        comparison.network !== src.run.network ||
        comparison.networkVersion !== src.run.networkVersion)
    )
      throw Error('Incompatible network')
    const peer = comparison ? await arrowSource(comparison, src.base!, src) : undefined
    const steps = times.map((t, i) =>
      peer ? peer.run.times.findIndex((v) => Date.parse(v) === Date.parse(t)) : range.first + i,
    )
    if (steps.some((k) => k < 0)) throw Error('Missing comparison times')
    const { signals } = await import('./districts')
    return signals(
      src.net,
      ids,
      points,
      codes,
      steps,
      peer ? peer.frame : (k) => this.getFrame(k),
      () => this.revision !== revision,
    )
  }
  async history(id: number, run: Run) {
    const src = this.src
    if (
      !src.base ||
      !run.analysis ||
      run.network !== src.run.network ||
      !run.networkVersion ||
      run.networkVersion !== src.run.networkVersion
    )
      return []
    const past = await arrowSource(run, src.base, src)
    return past.series?.(id) ?? []
  }
  async series(id: number) {
    if (this.src.series) return this.src.series(id)
    const src = this.src,
      result: import('./products').Reading[] = []
    for (let k = 0; k < src.run.times.length && src === this.src; k++) {
      const f = this.cache.get(k) ?? (await src.frame(k))
      result.push({ temp: f.temp[id], state: f.state[id], prob: f.prob[id] })
    }
    return result
  }
  tile(rev: number, z: number, x: number, y: number) {
    if (!rev || this.revision !== rev) return new ArrayBuffer(0)
    const scale = 2 ** z,
      ext = 4096,
      pad = 0.03
    const n = this.src.net
    const matches = this.index.search(
      (x - pad) / scale,
      (y - pad) / scale,
      (x + 1 + pad) / scale,
      (y + 1 + pad) / scale,
    )
    // Coalesce subpixel samples only on dense tiles. Keep highest state priority in each cell.
    const step =
      matches.length > 16000 ? Math.max(8, Math.ceil(Math.sqrt(matches.length / 12000) * 6)) : 0
    const cells = new Map<number, number>()
    const features: Feature[] = []
    const project = ([lon, lat]: Pair): Pair => [
      Math.round((mercX(lon) * scale - x) * ext),
      Math.round((mercY(lat) * scale - y) * ext),
    ]
    const draw = (i: number) => {
      const tags = { b: this.active[i] - 1 }
      const points = (
        n.paths?.[i] ?? [
          [n.x[i], n.y[i]],
          [n.endX[i], n.endY[i]],
        ]
      ).map(project)
      if (n.length[i] === 0) {
        features.push({ id: i, type: 1, tags, geometry: [points[0]] })
        return
      }
      // Clip long standalone lines before MVT quantization to its bounded coordinate range.
      const lines: Pair[][] = []
      for (let j = 1; j < points.length; j++) {
        let [ax, ay] = points[j - 1],
          [bx, by] = points[j]
        if (
          Math.min(ax, bx) > 4250 ||
          Math.max(ax, bx) < -154 ||
          Math.min(ay, by) > 4250 ||
          Math.max(ay, by) < -154
        )
          continue
        if (ax === bx && ay === by) bx++
        const dx = bx - ax,
          dy = by - ay
        let lo = 0,
          hi = 1
        for (const [p, d] of [
          [ax, dx],
          [ay, dy],
        ])
          if (d) {
            const a = (-154 - p) / d,
              b = (4250 - p) / d
            lo = Math.max(lo, Math.min(a, b))
            hi = Math.min(hi, Math.max(a, b))
          }
        if (hi < lo) continue
        const a: Pair = [Math.round(ax + dx * lo), Math.round(ay + dy * lo)],
          b: Pair = [Math.round(ax + dx * hi), Math.round(ay + dy * hi)]
        const last = lines.at(-1)?.at(-1)
        if (last && a[0] === last[0] && a[1] === last[1]) lines.at(-1)!.push(b)
        else lines.push([a, b])
      }
      if (lines.length) features.push({ id: i, type: 2, tags, geometry: lines })
    }
    for (const i of matches) {
      if (!this.active[i]) continue
      if (!step) {
        draw(i)
        continue
      }
      const key =
        Math.floor(((mercX(n.x[i]) * scale - x) * ext) / step) +
        65536 * Math.floor(((mercY(n.y[i]) * scale - y) * ext) / step)
      const prev = cells.get(key)
      if (prev === undefined || severity[this.current.state[i]] > severity[this.current.state[prev]])
        cells.set(key, i)
    }
    for (const i of cells.values()) draw(i)
    return fromGeojsonVt({ roads: { features } }, { extent: ext, version: 2 }).slice().buffer
  }
}
