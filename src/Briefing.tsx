import { useState } from 'react'
import { engine } from './client'
import type { Area, Signal } from './districts'
import { mapKeys, productTitles, windowAt } from './products'
import { hour, shortDate, type Run } from './model'
import { ChevronRight } from 'lucide-react'
import { bins, palettes, type Filter, type Snapshot } from './model'
export function Briefing({
  zone,
  info,
  runs,
  snap,
  filter,
  patch,
  area,
  setArea,
  pick,
}: {
  zone: string
  info: Run
  runs: Run[]
  snap: Snapshot
  filter: Filter
  patch: (p: Partial<Filter>) => void
  area?: number
  setArea: (id?: number) => void
  pick: (id: number) => void
}) {
  const { groups, outside, covered } = snap.districts!,
    chosen = groups.find((g) => g.id === area)
  const unit = (v: number) =>
    snap.points ? v + ' samples' : v < 0.1 && v > 0 ? '<0.1 km' : v.toFixed(1) + ' km'
  const l = filter.layer
  return (
    <section className="brief">
      <div className="title">
        <h3>
          {covered} regions · {groups.length} areas
        </h3>
        <label>
          <input
            type="checkbox"
            checked={filter.combine}
            onChange={(e) => {
              setArea()
              patch({ combine: e.target.checked })
            }}
          />
          Merge
        </label>
      </div>
      <p>Selected roads only · Experimental</p>
      <p>Shading by share · &lt;10% / 10–49% / ≥50%</p>
      {outside > 0 && <p>{unit(outside)} outside region boundaries</p>}
      {chosen ? (
        <div>
          <button className="link" onClick={() => setArea()}>
            ← All areas
          </button>
          <h3>{chosen.names.join(' · ')}</h3>
          <p>
            Region {chosen.codes.join(', ')} · {unit(chosen.total)}
          </p>
          {chosen.amounts
            .map((value, i) => ({ value, i }))
            .filter((x) => x.value)
            .sort((a, b) => b.value - a.value)
            .map(({ value, i }) => (
              <div className="legend" key={i}>
                <i style={{ background: palettes[l][i] }} />
                {bins[l][i]}
                <span>{unit(value)}</span>
              </div>
            ))}
          {chosen.bin > 0 && (
            <button className="link" onClick={() => pick(chosen.sample)}>
              Inspect a road <ChevronRight size={14} />
            </button>
          )}
          <Signals
            key={snap.revision + '-' + chosen.id}
            {...{ snap, filter, info, runs, chosen, zone }}
          />
        </div>
      ) : (
        groups.map((g) => (
          <button className="district" key={g.id} onClick={() => setArea(g.id)}>
            <i style={{ background: palettes[l][g.bin] }} />
            <span>
              <b>
                {g.names[0]}
                {g.names.length > 1 ? ' + ' + (g.names.length - 1) : ''}
              </b>
              <small>
                {bins[l][g.bin]} · {unit(g.amounts[g.bin])} of {unit(g.total)}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))
      )}
    </section>
  )
}
function Signals({
  snap,
  filter,
  info,
  runs,
  chosen,
  zone,
}: {
  snap: Snapshot
  filter: Filter
  info: Run
  runs: Run[]
  chosen: Area
  zone: string
}) {
  const [sets, setSets] = useState<{ label: string; rows: Signal[] }[]>([])
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false)
  const { first, last } = windowAt(info, filter.index, filter.hours)
  const times = info.times.slice(first, last + 1)
  const aligned = runs.filter(
    (r) =>
      !r.analysis &&
      r.networkVersion &&
      r.networkVersion === info.networkVersion &&
      r.network === info.network &&
      r.mode === info.mode &&
      r.id !== info.id &&
      times.every((t) => r.times.some((v) => Date.parse(t) === Date.parse(v))),
  )
  const other = aligned.find(
    (r) => r.model !== info.model && Date.parse(r.cycle) === Date.parse(info.cycle),
  )
  const prior = aligned
    .filter((r) => r.model === info.model && Date.parse(r.cycle) < Date.parse(info.cycle))
    .sort((a, b) => Date.parse(b.cycle) - Date.parse(a.cycle))[0]
  const amount = (v: number) =>
    (v > 0 && v < 0.01 ? '<0.01' : v.toFixed(2)) + (snap.points ? ' samples' : ' km')
  const stamp = (i: number) => shortDate(times[i], zone).slice(4) + ' ' + hour(times[i], zone)
  const compare = async () => {
    setBusy(true)
    setError(false)
    try {
      const result = []
      for (const run of [info, ...(info.analysis ? [] : [other, prior])]) {
        if (!run) continue
        const rows = await engine.hazards(
          snap.revision,
          chosen.codes,
          snap.points,
          run === info ? undefined : run,
        )
        result.push({
          label:
            run.model + ' · ' + shortDate(run.cycle, 'UTC').slice(4) + ' ' + hour(run.cycle) + ' UTC',
          rows,
        })
      }
      setSets(result)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="signals">
      {!sets.length ? (
        <button className="outline" disabled={busy} onClick={compare}>
          {busy ? 'Loading…' : other || prior ? 'Compare hazard timing' : 'Show hazard timing'}
        </button>
      ) : (
        <>
          <h3>Peak expected extent</h3>
          <p>
            Trajectory-weighted · First positive and peak times in{' '}
            {zone === 'UTC' ? 'UTC' : 'local time'}
          </p>
          {sets.map(({ label, rows }) => (
            <section key={label}>
              <b>{label}</b>
              {!rows.length ? (
                <p>No fractions available</p>
              ) : !rows[0].peak ? (
                <p>No positive fractions in available data</p>
              ) : (
                rows
                  .filter((x) => x.peak > 0)
                  .map((r) => (
                    <div key={r.name}>
                      <strong>
                        {r.name === 'prob' ? 'Ice' : productTitles[mapKeys.indexOf(r.name)]}
                      </strong>
                      <p>
                        {amount(r.peak)} of {amount(r.coverage)} · {stamp(r.at)}
                      </p>
                      <p>
                        First {stamp(r.first)} · {r.steps}/{times.length} steps
                      </p>
                      {isFinite(r.min) && (
                        <p>
                          {Math.round(r.min)}–{Math.round(r.max)} m at peak
                        </p>
                      )}
                    </div>
                  ))
              )}
            </section>
          ))}
        </>
      )}
      {error && <p role="alert">Hazard timing unavailable for this window.</p>}
    </div>
  )
}
