import type { Frame } from './data'
import type { Run } from './model'

export const probabilityKeys = [
  'subzero',
  'wet_subzero',
  'has_frost',
  'has_snow',
  'refreezing',
  'deposition',
  'freezing_rain_contact',
  'snow_accumulation',
]
export const mapKeys = [...probabilityKeys, 'water', 'snow', 'q10', 'q90']
const allKeys = [
  ...mapKeys,
  'pavement_temperature',
  'temperature_l2',
  'temperature_l3',
  'temperature_l4',
  'freezing_temperature',
  'ice',
  'frost',
  'air_temperature',
  'dew_point',
  'rain',
  'solid',
  'net_radiation',
  'sensible_heat',
  'latent_heat',
  'net_flux',
]
export const productTitles = [
  'Subzero pavement',
  'Wet & subzero',
  'Frost present',
  'Snow present',
  'Refreezing',
  'Frost deposition',
  'Freezing rain contact',
  'Snow accumulation',
  'Water film',
  'Snow water equivalent',
  'Temperature spread',
]
export function checkProducts(r: Run) {
  if (!r) throw Error('Missing run metadata')
  if (r.productSchema === undefined && r.products === undefined) return
  if (
    r.productSchema !== 1 ||
    !Array.isArray(r.products) ||
    r.products.some((k) => !allKeys.includes(k)) ||
    new Set(r.products).size !== r.products.length
  )
    throw Error('Invalid physical product schema.')
}
export function extraLayers(run: Run) {
  const keys = run.products ?? []
  return mapKeys
    .slice(0, -1)
    .flatMap((name, i) =>
      keys.includes(name) && (name !== 'q10' || keys.includes('q90')) ? [3 + i] : [],
    )
}
export type Reading = {
  temp: number
  state: number
  prob: number
  count?: number
  extra?: Record<string, number>
}
export function reading(keys: string[], get: (key: string) => unknown) {
  return Object.fromEntries(
    keys.map((key) => {
      const value = Number(get(key) ?? NaN)
      if (
        !isNaN(value) &&
        (!Number.isFinite(value) || (probabilityKeys.includes(key) && (value < 0 || value > 1)))
      )
        throw Error('Invalid ' + key)
      return [key, value]
    }),
  )
}
export function metric(f: Frame, i: number, layer: number) {
  if (layer === 1) return f.temp[i]
  if (layer === 2) return f.prob[i]
  if (layer === 13) return (f.extra?.q90[i] ?? NaN) - (f.extra?.q10[i] ?? NaN)
  return f.extra?.[mapKeys[layer - 3]]?.[i] ?? NaN
}

export const severity = [-1, 0, 1, 2, 4, 6, 7, 5, 9, 8]
// Use elapsed UTC time. A forecast window starts with the selected endpoint.
// Analysis looks back from it. Never extend a window outside this run.
export function subhourly(run: Run) {
  return run.intervalMinutes
    ? run.intervalMinutes < 60
    : run.times.some((v, i) => i > 0 && Date.parse(v) - Date.parse(run.times[i - 1]) < 3600000)
}
export function windowAt(run: Run, k: number, hours: number) {
  const t = run.times.map(Date.parse),
    span = hours * 3600000
  let first = k,
    last = k
  if (run.analysis) {
    while (first > 0 && t[k] - t[first - 1] < span) first--
  } else while (last + 1 < t.length && t[last + 1] - t[k] < span) last++
  const cadence = run.intervalMinutes
    ? run.intervalMinutes * 60000
    : Math.min(3600000, ...t.slice(1).map((x, i) => x - t[i]))
  const partial =
    t[last] - t[first] + cadence < span ||
    t.slice(first, last).some((x, i) => t[first + i + 1] - x > cadence)
  return { first, last, partial }
}
export async function reduceFrames(first: number, last: number, read: (i: number) => Promise<Frame>) {
  const f = await read(first)
  if (first === last) return f
  const out: Frame = {
    state: f.state.slice(),
    temp: f.temp.slice(),
    prob: f.prob.slice(),
    count: f.count.slice(),
    flags: f.flags?.slice(),
    extra: Object.fromEntries(Object.entries(f.extra ?? {}).map(([key, a]) => [key, a.slice()])),
  }
  for (let k = first + 1; k <= last; k++) {
    const g = await read(k)
    for (let i = 0; i < out.state.length; i++) {
      const a = out.state[i],
        b = g.state[i]
      out.state[i] = !a || !b ? 0 : severity[b] > severity[a] ? b : a
      out.temp[i] = Math.min(out.temp[i], g.temp[i])
      out.prob[i] = Math.max(out.prob[i], g.prob[i])
      out.count[i] = Math.min(out.count[i], g.count[i])
      if (out.flags && g.flags) out.flags[i] |= g.flags[i]
    }
    for (const [key, a] of Object.entries(out.extra!)) {
      const b = g.extra![key]
      if (key === 'q90') continue
      if (key === 'q10' && out.extra!.q90) {
        const hi = out.extra!.q90,
          other = g.extra!.q90
        for (let i = 0; i < a.length; i++) {
          const spread = other[i] - b[i]
          if (!Number.isFinite(spread) || spread > hi[i] - a[i]) {
            a[i] = b[i]
            hi[i] = other[i]
          }
        }
      } else for (let i = 0; i < a.length; i++) a[i] = Math.max(a[i], b[i])
    }
  }
  return out
}
