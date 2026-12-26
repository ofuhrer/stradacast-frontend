import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Layers,
  MapPin,
  Search,
  X,
  Check,
  Route,
} from 'lucide-react'
import {
  bins,
  colors,
  palettes,
  states,
  formatTemp,
  percent,
  cantons,
  hour,
  layers,
  type Filter as Settings,
  type Row,
  type Info,
  type Snapshot,
  type Scope,
} from './model'
import { Briefing } from './Briefing'
import { Meteogram } from './Meteogram'
import type { Reading } from './products'
import type { Run } from './model'
import { engine } from './client'

export function Dialog({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog">
        <div className="title">
          <h2>{title}</h2>
          <button onClick={close} aria-label="Close">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function ScopeDialog({
  info,
  current,
  apply,
  close,
}: {
  info: Info
  current: Scope
  apply: (s: Scope) => void
  close: () => void
}) {
  const [zone, setZone] = useState(current.zone),
    [roads, setRoads] = useState(current.roads),
    [q, setQ] = useState(''),
    [choices, setChoices] = useState<string[]>([])
  useEffect(() => {
    let live = true
    const t = setTimeout(
      () =>
        engine.roads(q).then((r) => {
          if (live) setChoices(r)
        }),
      120,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [q])
  return (
    <Dialog title="Select network" close={close}>
      <label className="label">
        Area
        <select value={zone} onChange={(e) => setZone(e.target.value)}>
          <option value="">{networkName(info)} · all available</option>
          {info.zones.map((c) => (
            <option key={c} value={c}>
              {cantons[c]} ({c})
            </option>
          ))}
        </select>
      </label>
      <div className="title">
        <b>Roads</b>
        <button className="link" onClick={() => setRoads([])}>
          Clear selection
        </button>
      </div>
      <p>
        {roads.length ? roads.length + ' selected' : 'All roads in the area'} ·{' '}
        {info.size.toLocaleString('en-GB')} samples in dataset
      </p>
      <input
        className="field"
        placeholder="Filter by road or section"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="choices">
        {Array.from(new Set([...roads, ...choices])).map((r) => (
          <button
            key={r}
            aria-pressed={roads.includes(r)}
            onClick={() => setRoads(roads.includes(r) ? roads.filter((x) => x !== r) : [...roads, r])}
          >
            {roads.includes(r) && <Check size={15} />}
            {r}
          </button>
        ))}
        {!choices.length && !roads.length && 'No matches'}
        {choices.length === 100 && <small>First 100 results. Refine your search to see more.</small>}
      </div>
      <div className="actions">
        <button onClick={() => apply({ zone: '', roads: [] })}>Reset network</button>
        <button className="primary" onClick={() => apply({ zone, roads })}>
          Apply selection
        </button>
      </div>
    </Dialog>
  )
}
// Keep the full swisstopo identifier in search and the detail panel.
function badge(id: string) {
  return /^\{[A-Fa-f0-9-]{36}\}$/.test(id) ? id.slice(1, 7) : id
}

function sectionName(row: Row) {
  const suffix = ' · ' + row.road.slice(0, 12)
  return row.road.startsWith('{') && row.name.endsWith(suffix)
    ? row.name.slice(0, -suffix.length)
    : row.name
}

function Road({ row, onPick }: { row: Row; onPick: (id: number) => void }) {
  return (
    <button
      className="road"
      onClick={() => onPick(row.id)}
      title={row.road + ' · ' + row.name + ' · ' + states[row.state]}
    >
      <span className="badge" title={row.road}>
        {badge(row.road)}
      </span>
      <span>{sectionName(row)}</span>
      <i style={{ background: colors[row.state] }} />
      <span>{formatTemp(row.temp)}</span>
    </button>
  )
}
export function Finder({ pick, snap }: { pick: (id: number) => void; snap: Snapshot }) {
  const [q, setQ] = useState(''),
    [results, setResults] = useState<Row[]>([])
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      if (q.trim())
        engine.page(0, q).then((x) => {
          if (live) setResults(x.rows.slice(0, 8))
        })
    }, 170)
    return () => {
      clearTimeout(t)
      live = false
    }
  }, [q, snap])
  return (
    <div className="finder shadow">
      <label>
        <Search />
        <input
          placeholder="Find a road…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQ('')
            if (e.key === 'Enter' && results[0]) {
              pick(results[0].id)
              setQ('')
            }
          }}
        />
        {q && (
          <button aria-label="Clear search" onClick={() => setQ('')}>
            <X size={16} />
          </button>
        )}
      </label>
      {q.trim() && (
        <div className="matches">
          {results.length
            ? results.map((r) => (
                <Road
                  key={r.id}
                  row={r}
                  onPick={(id) => {
                    setQ('')
                    pick(id)
                  }}
                />
              ))
            : 'No matching roads'}
        </div>
      )}
    </div>
  )
}
function measure(row: Row, l: number) {
  return !isFinite(row.metric)
    ? '—'
    : l < 11
      ? percent(row.metric)
      : row.metric.toFixed(2) + (l === 13 ? ' °C' : ' mm')
}
function networkName(info: Info) {
  const zones = info.cantons?.length ? info.cantons : info.zones.filter((code) => code !== '–')
  return zones.length === 1 ? cantons[zones[0]] || 'Selected network' : 'Switzerland'
}
export const scopeName = (f: Scope, info: Info) =>
  [
    cantons[f.zone] || (f.roads.length ? '' : networkName(info)),
    f.roads.length > 2 ? f.roads.length + ' roads' : f.roads.join(', '),
  ]
    .filter(Boolean)
    .join(' · ')
type OverviewProps = {
  zone: string
  runs: Run[]
  area?: number
  setArea: (id?: number) => void
  snap: Snapshot
  info: Info
  filter: Settings
  patch: (f: Partial<Settings>) => void
  scope: () => void
  pick: (id: number) => void
  all: () => void
  collapse: () => void
}
export function Overview({
  zone,
  runs,
  area,
  setArea,
  snap,
  info,
  filter,
  patch,
  scope,
  pick,
  all,
  collapse,
}: OverviewProps) {
  const [sort, setSort] = useState(false)
  const total = snap.counts.reduce((a, b) => a + b, 0),
    l = filter.layer
  const indices = bins[l].map((_, i) => i).filter((i) => snap.counts[i] || filter.only === i)
  if (indices[0] === 0) indices.push(indices.shift()!)
  const share = (i: number) => (100 * snap.counts[i]) / (total || 1)
  return (
    <aside className="overview shadow">
      <div className="title">
        <h2>{snap.districts ? 'Regional briefing' : 'Network overview'}</h2>
        <button className="outline icon" aria-label="Collapse overview" onClick={collapse}>
          <ChevronLeft size={18} />
        </button>
      </div>
      <button className="field" onClick={scope}>
        <MapPin size={20} />
        <span>{scopeName(filter, info)}</span>
        <ChevronDown size={18} />
      </button>
      <label className="field">
        <Layers size={20} />
        <span>{layers[l]}</span>
        <ChevronDown size={18} />
        <select
          aria-label="Map variable"
          value={l}
          onChange={(e) => patch({ layer: +e.target.value, only: -1 })}
        >
          {info.layers.map((i) => (
            <option key={i} value={i}>
              {layers[i]}
            </option>
          ))}
        </select>
      </label>
      <div
        title={snap.points ? 'Share of samples' : 'Share of selected road length'}
        className="distribution"
      >
        {indices.map((i) => (
          <div key={i} style={{ width: share(i) + '%', background: palettes[l][i] }} />
        ))}
      </div>
      {indices.map((i) => (
        <button
          key={i}
          className="legend"
          aria-pressed={filter.only === i}
          onClick={() => patch({ only: filter.only === i ? -1 : i })}
        >
          <i style={{ background: palettes[l][i] }} />
          {bins[l][i]}
          {filter.only === i && <Check size={15} />}
          <span>{share(i) > 0 && share(i) < 0.05 ? '<0.1' : share(i).toFixed(1)} %</span>
        </button>
      ))}
      {!snap.size && <p>No matching samples. Change the area or filter.</p>}
      {filter.hours > 0 && filter.hours * 60 > (info.intervalMinutes ?? 60) && (
        <p className="windowNote">
          Window ·{' '}
          {l === 0
            ? 'Highest priority state'
            : l === 1
              ? 'Minimum temperature'
              : l === 13
                ? 'Maximum spread'
                : l >= 11
                  ? 'Maximum amount'
                  : 'Peak fraction'}
        </p>
      )}
      {snap.districts ? (
        <Briefing {...{ zone, info, runs, area, setArea, snap, filter, patch, pick }} />
      ) : (
        <div className="priorities">
          <div className="title">
            <h3>
              {filter.sort === 'cold'
                ? 'Coldest roads'
                : filter.sort === 'ice'
                  ? 'Highest ice probability'
                  : 'Priority roads'}
            </h3>
            <button className="outline icon" aria-label="Rank roads" onClick={() => setSort(!sort)}>
              <Filter size={17} />
            </button>
          </div>
          {sort && (
            <div className="sort shadow">
              {(['priority', 'cold', 'ice'] as const).map((s, i) => (
                <button
                  key={s}
                  className={filter.sort === s ? 'active' : ''}
                  onClick={() => {
                    patch({ sort: s })
                    setSort(false)
                  }}
                >
                  {['Road state priority', 'Lowest surface temperature', 'Highest ice probability'][i]}
                </button>
              ))}
            </div>
          )}
          {snap.priority.map((r) => (
            <Road key={r.id} row={r} onPick={pick} />
          ))}
          <button className="link" onClick={all}>
            View all roads <ArrowRight size={17} />
          </button>
        </div>
      )}
    </aside>
  )
}
export function RoadsTable({
  info,
  snap,
  filter,
  pick,
  scope,
  patch,
}: {
  info: Info
  snap: Snapshot
  filter: Settings
  pick: (id: number) => void
  scope: () => void
  patch: OverviewProps['patch']
}) {
  const [q, setQ] = useState(''),
    [page, setPage] = useState(0),
    [result, setResult] = useState<{ rows: Row[]; count: number }>({ rows: [], count: 0 })
  useEffect(() => {
    let live = true
    const t = setTimeout(
      () =>
        engine.page(page * 50, q).then((r) => {
          if (live) {
            setResult(r)
            if (!r.rows.length && page) setPage(0)
          }
        }),
      100,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [snap, page, q])
  return (
    <section className="tableview shadow">
      <div className="tabletools">
        <button className="field" onClick={scope}>
          <MapPin size={17} />
          <span>{scopeName(filter, info)}</span>
          <ChevronDown size={16} />
        </button>
        <input
          className="field"
          placeholder="Find a road…"
          value={q}
          onChange={(e) => {
            setPage(0)
            setQ(e.target.value)
          }}
        />
        <select
          aria-label="Sort roads"
          value={filter.sort}
          onChange={(e) => patch({ sort: e.target.value as Settings['sort'] })}
        >
          <option value="priority">Road state priority</option>
          <option value="cold">Coldest first</option>
          <option value="ice">Highest ice probability</option>
        </select>
        {filter.only >= 0 && (
          <button className="link" onClick={() => patch({ only: -1 })}>
            {bins[filter.layer][filter.only]} <X size={16} />
          </button>
        )}
      </div>
      <div className="rows">
        <table>
          <thead>
            <tr>
              {[
                'Road',
                'Section',
                'Canton',
                'Elevation',
                filter.hours > 1 ? 'Priority state' : 'Road state',
                filter.hours > 1 ? 'Min surface' : 'Surface',
                filter.hours > 1 ? 'Peak ice fraction' : 'Ice probability',
                ...(filter.layer >= 3 ? [layers[filter.layer]] : []),
              ].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.id} onClick={() => pick(r.id)}>
                <td>
                  <button className="badge" title={r.road}>
                    {badge(r.road)}
                  </button>
                </td>
                <td>{r.name}</td>
                <td>{r.zone}</td>
                <td>{Number.isFinite(r.alt) ? Math.round(r.alt) + ' m' : '—'}</td>
                <td>
                  <i style={{ background: colors[r.state] }} />
                  {states[r.state]}
                </td>
                <td>{formatTemp(r.temp)}</td>
                <td>{percent(r.prob)}</td>
                {filter.layer >= 3 && <td>{measure(r, filter.layer)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!result.rows.length && <p>No matching samples</p>}
      </div>
      <div className="pager">
        {result.count.toLocaleString('en-GB')} samples · Page {page + 1} of{' '}
        {Math.ceil(result.count / 50) || 1}
        <button disabled={!page} aria-label="Previous page" onClick={() => setPage(page - 1)}>
          <ChevronLeft />
        </button>
        <button
          aria-label="Next page"
          disabled={(page + 1) * 50 >= result.count}
          onClick={() => setPage(page + 1)}
        >
          <ChevronRight />
        </button>
      </div>
    </section>
  )
}
export function Detail({
  filter,
  history,
  row,
  info,
  zone,
  k,
  step,
  close,
}: {
  filter: Settings
  history?: Run
  row: Row
  info: Info
  zone: string
  k: number
  step: (k: number) => void
  close: () => void
}) {
  const [failed, setFailed] = useState(false)
  const [series, setSeries] = useState<Reading[]>([])
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    let live = true
    setFailed(false)
    setSeries([])
    engine
      .series(row.id)
      .then((s) => {
        if (live) setSeries(s)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [row.id, info])
  return (
    <aside className="overview shadow detail">
      <div className="title">
        <span className="badge" title={row.road}>
          {badge(row.road)}
        </span>
        <h2>{sectionName(row)}</h2>
        <button onClick={close} aria-label="Back to overview">
          <X size={20} />
        </button>
      </div>
      <p className="location">
        {row.road.length > 6 ? row.road + ' · ' : ''}
        {cantons[row.zone]} {isFinite(row.alt) && '· ' + Math.round(row.alt) + ' m'} · #{row.id}
      </p>
      <div className="condition">
        <i style={{ background: colors[row.state] }} />
        {states[row.state]}
        <strong>{formatTemp(row.temp)}</strong>
      </div>
      {filter.hours > 0 && filter.hours * 60 > (info.intervalMinutes ?? 60) && (
        <p className="windowNote">
          Window · Highest priority state, minimum temperature and count, peak ice fraction
        </p>
      )}
      {series.length > 0 && !(row.flags & 1) && (
        <button className="meteoOpen primary" onClick={() => setExpanded(true)}>
          Road meteogram <ArrowRight size={16} />
        </button>
      )}
      {expanded && series.length > 0 && (
        <Meteogram
          id={row.id}
          name={sectionName(row)}
          run={info}
          history={history}
          series={series}
          k={k}
          hours={filter.hours}
          zone={zone}
          close={() => setExpanded(false)}
          step={step}
        />
      )}
      <dl>
        {filter.layer >= 3 && (
          <>
            <dt>{layers[filter.layer]}</dt>
            <dd>{measure(row, filter.layer)}</dd>
          </>
        )}
        <dt>Ice probability</dt>
        <dd>{percent(row.prob)}</dd>
        <dt>Surface temperature</dt>
        <dd>{formatTemp(row.temp)}</dd>
        {row.count > 0 && info.trajectoryCount && (
          <>
            <dt>Valid state trajectories</dt>
            <dd>
              {row.count} / {info.trajectoryCount}
            </dd>
          </>
        )}
        <dt>Location</dt>
        <dd>
          {row.point[1].toFixed(4)}, {row.point[0].toFixed(4)}
        </dd>
      </dl>
      {Boolean(row.flags & 1) && <p>Unsupported sample · no forecast</p>}
      {Boolean(row.flags & 2) && <p>Uncertain weather mapping</p>}
      {Boolean(row.flags & 4) && <p>Incomplete terrain or horizon coverage</p>}
      {failed && <p>Series unavailable. Use the timeline to read each frame.</p>}
      {series.length > 0 && (
        <>
          <h3>{info.analysis ? 'Analysis history' : 'Forecast by time'}</h3>
          <div className="series">
            {series.map((s, i) => (
              <button className={i === k ? 'active' : ''} key={i} onClick={() => step(i)}>
                <span>
                  {info.times.length > 24 &&
                    new Date(info.times[i]).toLocaleDateString('en-GB', {
                      timeZone: zone,
                      day: 'numeric',
                      month: 'short',
                    }) + ' '}
                  {hour(info.times[i], zone)}
                </span>
                <i style={{ background: colors[s.state] }} />
                {states[s.state]}
                <span>{formatTemp(s.temp)}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <button className="link" onClick={close}>
        <Route size={16} /> Network overview
      </button>
    </aside>
  )
}
