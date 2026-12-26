import { useState } from 'react'
import { ChevronDown, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { windowAt, subhourly } from './products'
import { hour, shortDate, type Run } from './model'

export function Timeline({
  busy,
  hours,
  setHours,
  runs,
  run,
  index,
  step,
  playing,
  toggle,
  choose,
  zone,
  setZone,
}: {
  busy: boolean
  hours: number
  setHours: (value: number) => void
  runs: Run[]
  run: Run
  index: number
  step: (k: number) => void
  playing: boolean
  toggle: () => void
  choose: (r: Run) => void
  zone: string
  setZone: (s: string) => void
}) {
  const [menu, setMenu] = useState(false)
  const times = run.times,
    last = times.length - 1,
    progress = last ? (index / last) * 100 : 0
  const { first, last: end, partial } = windowAt(run, index, hours)
  const label =
    first === end ? hour(times[index], zone) : hour(times[first], zone) + '–' + hour(times[end], zone)
  const edge = first === end ? 22 : 57
  const n = Math.max(1, Math.ceil(times.length / (window.innerWidth < 760 ? 5 : 8)))
  const local = zone !== 'UTC'
  return (
    <div className="timeline shadow">
      <div className="runbox">
        <button className="run" aria-label="Select run" onClick={() => setMenu(!menu)}>
          <span>
            <b>{run.model}</b>
            <small>
              {run.analysis
                ? 'Analysis'
                : run.mode === 'light'
                  ? 'Control'
                  : run.mode === 'full'
                    ? 'Ensemble'
                    : 'Run'}{' '}
              {hour(run.cycle)} UTC
            </small>
          </span>
          <ChevronDown size={18} />
        </button>
        {menu && (
          <div className="runmenu shadow">
            <strong>Available runs</strong>
            {runs.map((r) => (
              <button
                key={r.id}
                className={r.id === run.id ? 'active' : ''}
                onClick={() => {
                  setMenu(false)
                  choose(r)
                }}
              >
                <b>
                  {r.model}
                  {!r.analysis && r.mode === 'light' && ' · Control'}
                </b>
                <small>
                  {shortDate(r.cycle, 'UTC', true)} · {hour(r.cycle)} UTC
                </small>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="transport">
        <button aria-label="Previous time" disabled={!index} onClick={() => step(index - 1)}>
          <SkipBack size={15} fill="currentColor" />
        </button>
        <button
          className="play"
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={!last}
          onClick={toggle}
        >
          {playing ? <Pause size={18} fill="white" /> : <Play size={19} fill="white" />}
        </button>
        <button aria-label="Next time" disabled={index === last} onClick={() => step(index + 1)}>
          <SkipForward size={15} fill="currentColor" />
        </button>
      </div>
      <select
        disabled={busy}
        className="interval"
        aria-label="Time aggregation"
        value={hours}
        onChange={(e) => setHours(+e.target.value)}
      >
        {subhourly(run) && <option value={0}>Native</option>}
        {[1, 3, 6, 12, 24].map((h) => (
          <option key={h} value={h}>
            {h === 24 ? '24 h' : h + ' h'}
          </option>
        ))}
      </select>
      <div className="time">
        <div className="date" style={progress < 50 ? { right: 0 } : { left: 0 }}>
          {shortDate(times[first], zone)}
          {shortDate(times[first], zone) !== shortDate(times[end], zone)
            ? ' – ' +
              new Date(times[end]).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                timeZone: zone,
              })
            : ''}
          {partial ? ' · partial' : ''}
        </div>
        <div className="track">
          <div
            className="bubble"
            style={{ left: 'clamp(' + edge + 'px,' + progress + '%, calc(100% - ' + edge + 'px))' }}
          >
            {label}
          </div>
          <input
            aria-label="Valid time"
            aria-valuetext={times[first] + ' through ' + times[end] + (partial ? ' partial' : '')}
            type="range"
            min={0}
            max={last || 1}
            disabled={!last}
            value={index}
            onChange={(e) => step(+e.target.value)}
            style={{
              background:
                'linear-gradient(to right,#c6cfdd ' +
                (100 * first) / (last || 1) +
                '%,var(--blue) ' +
                (100 * first) / (last || 1) +
                '% ' +
                (100 * end) / (last || 1) +
                '%,#c6cfdd ' +
                (100 * end) / (last || 1) +
                '%)',
            }}
          />
          {times.map(
            (s, k) =>
              k % n === 0 && (
                <button
                  key={s}
                  className="tick"
                  onClick={() => step(k)}
                  style={{ left: (last ? (k / last) * 100 : 0) + '%' }}
                >
                  {hour(s, zone)}
                </button>
              ),
          )}
        </div>
      </div>
      <button
        className="utc"
        title="Switch between UTC and Europe/Zurich"
        onClick={() => setZone(local ? 'UTC' : 'Europe/Zurich')}
      >
        {local
          ? new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' })
              .formatToParts(new Date(times[index]))
              .find((x) => x.type === 'timeZoneName')?.value
          : 'UTC'}
      </button>
    </div>
  )
}
