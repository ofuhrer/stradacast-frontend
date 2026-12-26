import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { colors, states, hour, shortDate, type Run } from './model'
import { windowAt, type Reading } from './products'
import { engine } from './client'
const blue = '#124cc1',
  violet = '#7640bb',
  orange = '#be5617',
  teal = '#007965',
  red = '#c73249',
  grey = '#576980'
type Trace = [string, string, string]
const tracks: { name: string; unit: string; lines: Trace[] }[] = [
  {
    name: 'Temperature',
    unit: '°C',
    lines: [
      ['temp', 'Surface', blue],
      ['pavement_temperature', 'Pavement', orange],
      ['air_temperature', 'Air', grey],
      ['dew_point', 'Dew point', teal],
      ['freezing_temperature', 'Freezing point', violet],
    ],
  },
  {
    name: 'Pavement profile',
    unit: '°C',
    lines: [
      ['temperature_l2', 'Layer 2', blue],
      ['temperature_l3', 'Layer 3', teal],
      ['temperature_l4', 'Layer 4', orange],
    ],
  },
  {
    name: 'Surface stores',
    unit: 'mm water equivalent',
    lines: [
      ['water', 'Water', blue],
      ['snow', 'Snow', violet],
      ['ice', 'Ice', red],
      ['frost', 'Frost', teal],
    ],
  },
  {
    name: 'Precipitation',
    unit: 'mm / interval',
    lines: [
      ['rain', 'Rain', blue],
      ['solid', 'Solid', violet],
    ],
  },
  {
    name: 'Conditions',
    unit: '%',
    lines: [
      ['prob', 'Ice', red],
      ['has_frost', 'Frost', teal],
      ['has_snow', 'Snow', violet],
      ['wet_subzero', 'Wet & subzero', blue],
      ['subzero', 'Subzero', grey],
    ],
  },
  {
    name: 'Processes',
    unit: '% per interval',
    lines: [
      ['refreezing', 'Refreezing', blue],
      ['deposition', 'Frost deposition', teal],
      ['freezing_rain_contact', 'Freezing rain contact', red],
      ['snow_accumulation', 'Snow accumulation', violet],
    ],
  },
  {
    name: 'Energy balance',
    unit: 'W/m²',
    lines: [
      ['net_radiation', 'Net radiation', orange],
      ['sensible_heat', 'Sensible', blue],
      ['latent_heat', 'Latent', teal],
      ['net_flux', 'Net flux', grey],
    ],
  },
]
function value(r: Reading, key: string) {
  return key === 'temp' ? r.temp : key === 'prob' ? r.prob : (r.extra?.[key] ?? NaN)
}
type Timed = Reading & { time: string }
export function Meteogram({
  id,
  name,
  run,
  history,
  series,
  k,
  hours,
  zone,
  close,
  step,
}: {
  id: number
  name: string
  run: Run
  history?: Run
  series: Reading[]
  k: number
  hours: number
  zone: string
  close: () => void
  step: (k: number) => void
}) {
  const [prior, setPrior] = useState<Timed[]>([]),
    [failed, setFailed] = useState(false)
  const [cursor, setCursor] = useState<number>()
  useEffect(() => {
    if (!history) return
    let live = true
    engine
      .history(id, history)
      .then((rows) => {
        if (live) {
          setCursor(undefined)
          setPrior(
            rows
              .map((r, i) => ({ ...r, time: history.times[i] }))
              .filter(
                (r) =>
                  Date.parse(r.time) <= Date.parse(run.cycle) &&
                  Date.parse(r.time) < Date.parse(run.times[0]),
              ),
          )
        }
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [history, id, run])
  const data = [...prior, ...series.map((r, i) => ({ ...r, time: run.times[i] }))]
  const offset = prior.length,
    n = data.length,
    j = cursor ?? k + offset,
    current = data[j]
  const times = data.map((d) => Date.parse(d.time))
  const width = 900
  const span = times[n - 1] - times[0]
  const x = (i: number) => (span ? (width * (times[i] - times[0])) / span : width / 2)
  const left = (i: number) => (i ? (x(i - 1) + x(i)) / 2 : 0)
  const right = (i: number) => (i < n - 1 ? (x(i) + x(i + 1)) / 2 : width)
  const window = windowAt(run, k, hours)
  const band = data.some((d) => Number.isFinite(d.extra?.q10) && Number.isFinite(d.extra?.q90))
  function inspect(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect(),
      pos = ((e.clientX - rect.left) * width) / rect.width
    setCursor(data.findIndex((_, i) => right(i) >= Math.min(width, pos)))
  }
  function guides() {
    return (
      <>
        <rect width={left(offset)} height={100} fill="#e9eff5" />
        <rect
          x={left(window.first + offset)}
          width={right(window.last + offset) - left(window.first + offset)}
          height={100}
          fill="#dce9ff"
        />
        <line x1={x(j)} x2={x(j)} y2="100" stroke="#667891" strokeDasharray="4 3" strokeWidth={1.5} />
      </>
    )
  }
  const precision = (v: number, unit: string) =>
    Number.isFinite(v)
      ? unit.startsWith('%')
        ? Math.round(v) + '%'
        : v.toFixed(unit.startsWith('mm') ? 2 : 1)
      : '—'
  return (
    <dialog
      className="meteo"
      aria-label="Road meteogram"
      ref={(d) => {
        if (d && !d.open) d.showModal()
      }}
      onCancel={close}
    >
      <div className="mhead">
        <div className="title">
          <h2>{name}</h2>
          <button aria-label="Close meteogram" onClick={close}>
            <X />
          </button>
        </div>
        <small>
          {prior.length ? 'KENDA history · ' : ''}
          {run.model} ·{' '}
          {run.analysis ? 'Analysis' : run.mode === 'light' ? 'Control forecast' : 'Forecast'} ·{' '}
          {run.trajectoryCount ? run.trajectoryCount + ' trajectories' : 'Experimental'}
          {failed ? ' · History unavailable' : ''}
        </small>
        <div className="readout">
          <b>
            {j < offset || run.analysis ? 'Analysis' : 'Forecast'} · {shortDate(current.time, zone)}{' '}
            {hour(current.time, zone)} {zone === 'UTC' ? 'UTC' : 'local'}
          </b>
          <span>
            <i style={{ background: colors[current.state] }} />
            {states[current.state]}
          </span>
        </div>
        <input
          type="range"
          aria-label="Inspect meteogram time"
          min={0}
          max={n - 1}
          value={j}
          disabled={n === 1}
          onChange={(e) => setCursor(+e.target.value)}
        />
        <div className="axis">
          {[...new Set([0, Math.floor((n - 1) / 2), n - 1])].map((i) => (
            <span key={i}>
              {shortDate(data[i].time, zone).slice(4)} {hour(data[i].time, zone)}
            </span>
          ))}
        </div>
      </div>
      <div className="plots" onPointerMove={inspect} onPointerDown={inspect}>
        <svg
          className="states"
          viewBox="0 0 900 9"
          preserveAspectRatio="none"
          aria-label="Road state through time"
        >
          {data.map((d, i) => (
            <rect key={i} x={left(i)} width={right(i) - left(i)} height={9} fill={colors[d.state]} />
          ))}
        </svg>
        {tracks.map(({ name, unit, lines }, panel) => {
          const pct = unit.startsWith('%'),
            scale = pct ? 100 : 1
          const visible = lines.filter(([key]) => data.some((d) => Number.isFinite(value(d, key))))
          if (!visible.length) return null
          const ranges = visible
            .flatMap(([key]) => data.map((d) => value(d, key) * scale))
            .filter(Number.isFinite)
          if (panel === 0 && band)
            for (const d of data)
              for (const q of ['q10', 'q90']) if (Number.isFinite(value(d, q))) ranges.push(value(d, q))
          const low = Math.min(0, Math.floor(Math.min(...ranges)))
          const peak = Math.max(...ranges)
          const high = pct
            ? 100
            : unit.startsWith('mm') && peak > 0 && peak < 1
              ? Math.max(0.01, Math.ceil(peak * 100) / 100)
              : Math.max(1, Math.ceil(peak))
          const y = (v: number) => 95 - (90 * (v - low)) / (high - low)
          return (
            <section key={name}>
              <h3>
                {name} <small>{unit}</small>
              </h3>
              <div className="tracekeys">
                {visible.map(([key, label, c]) => (
                  <span key={key}>
                    <i style={{ background: c }} />
                    {label} <b>{precision(value(current, key) * scale, unit)}</b>
                  </span>
                ))}
                {panel === 0 && band && (
                  <span>
                    P10–P90{' '}
                    <b>
                      {precision(value(current, 'q10'), unit)} / {precision(value(current, 'q90'), unit)}
                    </b>
                  </span>
                )}
              </div>
              <div className="plot">
                <svg
                  viewBox="0 0 900 100"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={name + ' in ' + unit}
                >
                  {guides()}
                  {data.map(
                    (d, i) =>
                      i > 0 &&
                      i < n - 1 &&
                      i % Math.max(1, Math.ceil(n / 6)) === 0 && (
                        <line
                          key={d.time}
                          x1={x(i)}
                          x2={x(i)}
                          y2={100}
                          stroke="#8595af"
                          opacity={0.17}
                        />
                      ),
                  )}
                  <path d={'M0 ' + y(0) + 'H900'} stroke="#99a6b8" strokeWidth="1" />
                  {panel === 0 &&
                    band &&
                    data.slice(1).map((d, i) => {
                      const v = [
                        value(data[i], 'q10'),
                        value(data[i], 'q90'),
                        value(d, 'q90'),
                        value(d, 'q10'),
                      ]
                      return (
                        v.every(Number.isFinite) && (
                          <polygon
                            key={i}
                            points={v.map((a, p) => x(i + Number(p >= 2)) + ',' + y(a)).join(' ')}
                            fill="#558fee"
                            opacity=".21"
                          />
                        )
                      )
                    })}
                  {visible.map(([key, , color], line) => {
                    const vals = data.map((d) => value(d, key) * scale)
                    return (
                      <g key={key}>
                        {panel === 3 ? (
                          vals.map(
                            (v, i) =>
                              Number.isFinite(v) &&
                              v > 0 && (
                                <rect
                                  key={i}
                                  x={left(i) + (line * (right(i) - left(i))) / 2}
                                  width={(right(i) - left(i)) * 0.47}
                                  y={y(v)}
                                  height={y(0) - y(v)}
                                  fill={color}
                                />
                              ),
                          )
                        ) : (
                          <path
                            d={vals
                              .map((v, i) =>
                                Number.isFinite(v)
                                  ? (Number.isFinite(vals[i - 1]) ? 'L' : 'M') + x(i) + ' ' + y(v)
                                  : '',
                              )
                              .join(' ')}
                            fill="none"
                            stroke={color}
                            strokeWidth="1.7"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                        {Number.isFinite(vals[j]) && (
                          <circle cx={x(j)} cy={y(vals[j])} r={4} fill={color} />
                        )}
                      </g>
                    )
                  })}
                </svg>
                <small>{high}</small>
                <small>{low}</small>
              </div>
            </section>
          )
        })}
      </div>
      <div className="mfoot">
        <small>
          Raw fractions · Blue marks the map window{prior.length ? ' · Grey marks prior analysis' : ''}
        </small>
        <button
          disabled={j < offset}
          className="primary"
          onClick={() => {
            step(j - offset)
            close()
          }}
        >
          Show on map
        </button>
      </div>
    </dialog>
  )
}
