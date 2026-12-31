import { checkProducts, productTitles } from './products'
import type { Districts } from './districts'
export const cantons: Record<string, string> = {
  ZH: 'Zürich',
  BE: 'Bern',
  LU: 'Luzern',
  UR: 'Uri',
  SZ: 'Schwyz',
  OW: 'Obwalden',
  NW: 'Nidwalden',
  GL: 'Glarus',
  ZG: 'Zug',
  FR: 'Fribourg',
  SO: 'Solothurn',
  BS: 'Basel-Stadt',
  BL: 'Basel-Landschaft',
  SH: 'Schaffhausen',
  AR: 'Appenzell Ausserrhoden',
  AI: 'Appenzell Innerrhoden',
  SG: 'St. Gallen',
  GR: 'Graubünden',
  AG: 'Aargau',
  TG: 'Thurgau',
  TI: 'Ticino',
  VD: 'Vaud',
  VS: 'Valais',
  NE: 'Neuchâtel',
  GE: 'Genève',
  JU: 'Jura',
  LI: 'Liechtenstein',
  '–': 'Unassigned',
}
export const states = [
  'No data',
  'Dry',
  'Damp',
  'Wet',
  'Standing water',
  'Snow',
  'Slush',
  'Frost',
  'Ice',
  'Snow and ice',
]
export const colors = [
  '#99a3b1',
  '#17b64a',
  '#31c9c2',
  '#078af5',
  '#2250bc',
  '#9956ef',
  '#ff9f00',
  '#d347b0',
  '#fa5355',
  '#872a61',
]
export const layers = ['Road state', 'Surface temperature', 'Ice probability', ...productTitles] as const
export type Layer = (typeof layers)[number]
export const bins = [
  states,
  ['No data', 'Below −5 °C', '−5 to <0 °C', '0 to <2 °C', '2 to <5 °C', '5 °C and above'],
  ['No data', 'Below 10%', '10 to <30%', '30 to <50%', '50 to <80%', '80% and above'],
]
export const palettes = [
  colors,
  [colors[0], '#7140d5', '#1476e5', '#23baba', '#f9a32e', '#dc5245'],
  [colors[0], '#1bac70', '#6ebc51', '#e8bb15', '#fd8033', '#df3157'],
]
for (let i = 0; i < 8; i++) {
  bins.push(bins[2])
  palettes.push(palettes[2])
}
export const cuts = [
  [0.01, 0.1, 0.5, 1],
  [0.1, 1, 5, 10],
  [0.5, 1, 2, 4],
]
for (const [i, [a, b, c, d]] of cuts.entries()) {
  const unit = i === 2 ? '°C' : 'mm'
  bins.push([
    'No data',
    'Below ' + a + ' ' + unit,
    a + ' to <' + b + ' ' + unit,
    b + ' to <' + c + ' ' + unit,
    c + ' to <' + d + ' ' + unit,
    d + ' ' + unit + ' and above',
  ])
  palettes.push([colors[0], '#95cfc7', '#4eafd1', '#3a7cd6', '#6657c9', '#7d298d'])
}
export type Pair = [number, number]
export type Box = [Pair, Pair]
export type Run = {
  id: string
  model: string
  cycle: string
  times: string[]
  source: string
  network: string
  frames?: string[]
  trajectoryCount?: number
  provenance?: {
    schema: 1 | 2
    sampling?: 'rotating-4-v1'
    drawsPerMember?: number
    weatherByDraw?: number[][]
    engine: string
    packageVersion?: string
    buildId?: string
    observationMode?: 'off' | 'measured' | 'nearby' | 'both'
    nativeId: string
    weatherCount: number
    physicalCount: number
    initialization: string
  }
  mode?: 'light' | 'full'
  cantons?: string[]
  analysis?: boolean
  strips?: string[]
  blockSize?: number
  productSchema?: number
  products?: string[]
  intervalMinutes?: number
  networkVersion?: string
  statistic?: string
}
export type Info = Run & { size: number; zones: string[]; layers: number[] }
export type Row = {
  id: number
  name: string
  road: string
  zone: string
  point: Pair
  alt: number
  length: number
  state: number
  temp: number
  prob: number
  count: number
  flags: number
  metric: number
  bin: number
}
export type Scope = { zone: string; roads: string[] }
export type Filter = Scope & {
  hours: number
  regional: boolean
  combine: boolean
  layer: number
  index: number
  only: number
  sort: 'priority' | 'cold' | 'ice'
}
export type Snapshot = {
  districts?: Districts
  bounds: Box
  counts: number[]
  size: number
  priority: Row[]
  revision: number
  km: number
  points: boolean
}
export function formatTemp(value: number) {
  return Number.isFinite(value) ? value.toFixed(1) + ' °C' : '—'
}
export function percent(v: number) {
  return Number.isFinite(v) ? Math.round(v * 100) + '%' : '—'
}
export const shortDate = (s: string, zone: string, year = false) =>
  new Date(s)
    .toLocaleDateString('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: year ? 'numeric' : undefined,
    })
    .replace(',', '')
export const hour = (s: string, zone = 'UTC') =>
  new Date(s).toLocaleTimeString('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
function validSampling(r: Run, p: NonNullable<Run['provenance']>) {
  if (p.schema === 1)
    return p.sampling === undefined && p.weatherCount * p.physicalCount === r.trajectoryCount
  if (
    p.schema !== 2 ||
    p.sampling !== 'rotating-4-v1' ||
    r.analysis ||
    p.weatherCount !== 21 ||
    p.physicalCount !== 16 ||
    p.drawsPerMember !== 4 ||
    r.trajectoryCount !== 84 ||
    !Array.isArray(p.weatherByDraw) ||
    p.weatherByDraw.length !== 16
  )
    return false
  const order = [0, 5, 3, 6, 1, 4, 2, 7]
  return p.weatherByDraw.every((group, draw) => {
    const first = order.indexOf(Math.min(draw, 15 - draw))
    const expected = Array.from({ length: 21 }, (_, i) => i).filter(
      (m) => m % 8 === first || (m + 2) % 8 === first,
    )
    return (
      Array.isArray(group) &&
      group.length === expected.length &&
      group.every((m, i) => m === expected[i])
    )
  })
}

export function checkRun(r: Run) {
  checkProducts(r)
  const iso = (s: string) =>
    typeof s === 'string' && /T.*(Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s))
  if (
    !r ||
    ![r.model, r.id, r.source, r.network].every((v) => typeof v === 'string' && v.trim()) ||
    !iso(r.cycle) ||
    !Array.isArray(r.times) ||
    !r.times.length ||
    r.times.some((v, i) => !iso(v) || (i && Date.parse(v) <= Date.parse(r.times[i - 1])))
  )
    throw Error('Provide a model, source, network, cycle and increasing ISO dates with time zones.')
  const p = r.provenance
  if (
    p !== undefined &&
    (!p ||
      !validSampling(r, p) ||
      ![p.engine, p.initialization, p.nativeId].every((v) => typeof v === 'string' && v.trim()) ||
      ![p.weatherCount, p.physicalCount].every((v) => Number.isSafeInteger(v) && v > 0) ||
      (p.observationMode !== undefined &&
        !['off', 'measured', 'nearby', 'both'].includes(p.observationMode)) ||
      (p.packageVersion != null && typeof p.packageVersion !== 'string'))
  )
    throw Error('Unsupported or inconsistent forecast provenance.')
}
