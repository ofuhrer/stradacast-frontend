import { useEffect, useRef, useState, useEffectEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Map as MapIcon,
  Shapes,
  List,
  FolderOpen,
  CircleHelp,
  PanelLeftOpen,
  Upload,
  Radio,
  X,
} from 'lucide-react'
import '@fontsource-variable/inter/index.css'
import './style.css'
import { MapView } from './MapView'
import { engine } from './client'
import { demoRuns } from './data'
import { subhourly } from './products'
import { Timeline } from './Timeline'
import { Overview, Detail, Dialog, Finder, RoadsTable, ScopeDialog } from './Panels'
import { checkRun, shortDate, type Run, type Snapshot, type Filter, type Row, type Info } from './model'
const initial: Filter = {
  hours: 1,
  regional: false,
  combine: true,
  layer: 0,
  only: -1,
  zone: '',
  roads: [],
  index: 0,
  sort: 'priority',
}
type Catalog = { url: string; runs: Run[]; file?: File }
const demo: Catalog = { url: '', runs: demoRuns }
async function catalog(url: string): Promise<Catalog> {
  const uri = new URL(url, location.href)
  if (!['http:', 'https:'].includes(uri.protocol)) throw Error('Use an HTTP or HTTPS catalogue URL.')
  const r = await fetch(uri, { cache: 'no-store' })
  if (!r.ok) throw Error('Catalogue unavailable (' + r.status + ').')
  const { runs } = await r.json()
  if (!Array.isArray(runs) || !runs.length) throw Error('No published runs in this catalogue.')
  for (const run of runs) {
    checkRun(run)
    if (!Array.isArray(run.frames) || run.frames.length !== run.times.length)
      throw Error('Missing forecast frames.')
  }
  return { url: uri.href, runs }
}
const defaultUrl = new URLSearchParams(location.search).get('feed')
function App() {
  const [source, setSource] = useState<Catalog>(demo),
    [info, setInfo] = useState<Info>(),
    [snap, setSnap] = useState<Snapshot>()
  const [area, setArea] = useState<number>()
  const [filter, setFilter] = useState(initial),
    [playing, setPlaying] = useState(false),
    [busy, setBusy] = useState(false)
  const [zone, setZone] = useState('UTC'),
    [table, setTable] = useState(false),
    [row, setRow] = useState<Row | null>(null)
  const [modal, setModal] = useState(''),
    [error, setError] = useState(''),
    [url, setUrl] = useState(defaultUrl || '/continuous/catalog.json')
  const [collapsed, setCollapsed] = useState(window.innerWidth <= 760),
    [follow, setFollow] = useState(true)
  const lock = useRef(false)
  const isDemo = !source.url && !source.file
  const close = () => setModal('')
  function fail(e: unknown) {
    setPlaying(false)
    setError(e instanceof Error ? e.message : String(e))
  }
  async function load(next: Catalog | Promise<Catalog>, run?: Run, keep = false) {
    if (lock.current) return
    lock.current = true
    setPlaying(false)
    setBusy(true)
    setError('')
    try {
      const c = await next
      const sameTime =
        keep && info && !info.analysis && run && !run.analysis
          ? run.times.findIndex((t) => Date.parse(t) === Date.parse(info.times[filter.index]))
          : -1
      const start = sameTime >= 0 ? sameTime : c === demo ? 6 : 0
      const meta = await engine.load(run ?? c.runs[0], c.file ?? null, c.url, start)
      const f = {
        ...initial,
        ...(keep ? filter : {}),
        index: meta.analysis ? meta.times.length - 1 : start,
      }
      if (subhourly(meta) && f.hours === 1 && (!keep || !info || !subhourly(info))) f.hours = 0
      if (!subhourly(meta) && !f.hours) f.hours = 1
      if (!meta.layers.includes(f.layer)) {
        f.layer = 0
        f.only = -1
      }
      const s = await engine.select(f)
      setArea(undefined)
      setSource(c.file ? { ...c, runs: [meta] } : c)
      setInfo(meta)
      setFilter(f)
      setSnap(s)
      setRow(null)
      close()
    } catch (e) {
      fail(e)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    void load(defaultUrl ? catalog(defaultUrl) : demo)
  }, [])
  const refresh = useEffectEvent(async () => {
    if (!info || lock.current) return
    const previous = source.url
    try {
      const fresh = await catalog(source.url)
      if (lock.current || previous !== activeSource.current) return
      const latest = fresh.runs.find((r) => r.model === info.model)
      if (latest && latest.id !== info.id) await load(fresh, latest, true)
      else
        setSource({
          ...fresh,
          runs: fresh.runs.some((r) => r.id === info.id) ? fresh.runs : [...fresh.runs, info],
        })
    } catch {
      setError('Refresh failed. Displaying the previously loaded run.')
    }
  })
  const activeSource = useRef('')
  activeSource.current = source.url
  useEffect(() => {
    if (!source.url || !follow) return
    const timer = setInterval(() => refresh(), 60000)
    return () => clearInterval(timer)
  }, [source.url, follow])
  async function patch(p: Partial<Filter>, animate = false) {
    if (lock.current) return
    if (!animate) setPlaying(false)
    const f = { ...filter, ...p }
    lock.current = true
    setBusy(true)
    try {
      const next = await engine.select(f)
      setRow(row && !('roads' in p) ? await engine.detail(row.id) : null)
      setFilter(f)
      setSnap(next)
      setError('')
    } catch (e) {
      fail(e)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!playing || !info || busy) return
    const id = setTimeout(() => {
      if (filter.index === info.times.length - 1) setPlaying(false)
      else void patch({ index: filter.index + 1 }, true)
    }, 1100)
    return () => clearTimeout(id)
  }, [playing, filter, busy, info])
  function toggle() {
    if (!playing && filter.index === info!.times.length - 1) void patch({ index: 0 }, true)
    setPlaying(!playing)
  }
  function open(s: string) {
    setError('')
    setPlaying(false)
    setModal(s)
  }
  async function pick(id: number) {
    setPlaying(false)
    if (filter.regional) await patch({ regional: false })
    setRow(await engine.detail(id))
    setCollapsed(false)
    setTable(false)
  }
  // Scrubbing may outpace I/O on national frames. Keep the most recent intent.
  const nextTime = useRef<number | null>(null)
  const step = (index: number) => {
    setPlaying(false)
    if (lock.current) {
      nextTime.current = index
      return
    }
    void patch({ index })
  }
  useEffect(() => {
    if (busy || nextTime.current === null || !info) return
    const target = nextTime.current
    nextTime.current = null
    if (target !== filter.index && target < info.times.length) void patch({ index: target })
  }, [busy, info, filter.index])
  const scope = () => open('scope')
  const key =
    info?.network + '|' + filter.zone + (filter.roads.length ? '|roads:' + filter.roads.join(',') : '')
  return (
    <>
      <header>
        <div className="word">
          <img src="/mark.svg" alt="" />
          StradaCast
        </div>
        <nav>
          {['Map', 'Regions', 'Table'].map((s, i) => (
            <button
              key={s}
              disabled={busy}
              aria-label={s}
              className={(table ? 2 : filter.regional ? 1 : 0) === i ? 'tab selected' : 'tab'}
              onClick={() => {
                setTable(i === 2)
                if (i !== 2 && filter.regional !== (i === 1)) {
                  setArea(undefined)
                  void patch({ regional: i === 1 })
                }
                setRow(null)
              }}
            >
              {i === 2 ? <List /> : i === 1 ? <Shapes /> : <MapIcon />}
              <span>{i === 0 ? 'Roads' : s}</span>
            </button>
          ))}
        </nav>
        <button className="status" onClick={() => open('help')}>
          <i />
          {isDemo
            ? 'Demo data'
            : source.file
              ? 'Local data'
              : info?.source.startsWith('Synthetic')
                ? 'Synthetic data'
                : 'Experimental'}
        </button>
        <button className="outline data" aria-label="Open data" onClick={() => open('data')}>
          <FolderOpen />
          <span>Open data</span>
        </button>
        <button className="help" aria-label="Help and sources" onClick={() => open('help')}>
          <CircleHelp size={27} />
        </button>
      </header>
      <main>
        <MapView
          snap={snap}
          layer={filter.layer}
          scopeKey={key}
          zone={filter.zone}
          selected={row}
          onPick={pick}
          area={area}
          onArea={(id) => {
            setArea(id)
            setCollapsed(false)
          }}
          hidden={table}
          demo={isDemo}
          help={() => open('help')}
        />
        {info && snap ? (
          <>
            {table ? (
              <RoadsTable
                info={info}
                snap={snap}
                filter={filter}
                patch={patch}
                scope={scope}
                pick={pick}
              />
            ) : (
              <>
                {!filter.regional && <Finder snap={snap} pick={pick} />}
                {row ? (
                  <Detail
                    row={row}
                    filter={filter}
                    history={source.runs.find(
                      (r) =>
                        !info.analysis &&
                        r.analysis &&
                        r.network === info.network &&
                        r.networkVersion === info.networkVersion,
                    )}
                    info={info}
                    zone={zone}
                    k={filter.index}
                    step={step}
                    close={() => setRow(null)}
                  />
                ) : collapsed ? (
                  <button
                    className="expand shadow"
                    aria-label="Network overview"
                    onClick={() => setCollapsed(false)}
                  >
                    <PanelLeftOpen />
                  </button>
                ) : (
                  <Overview
                    zone={zone}
                    runs={source.runs}
                    area={area}
                    setArea={setArea}
                    pick={pick}
                    snap={snap}
                    info={info}
                    filter={filter}
                    patch={patch}
                    scope={scope}
                    all={() => setTable(true)}
                    collapse={() => setCollapsed(true)}
                  />
                )}
              </>
            )}
            <Timeline
              busy={busy}
              hours={filter.hours}
              setHours={(hours) => patch({ hours })}
              run={info}
              runs={source.runs}
              choose={(r) => {
                if (source.url) setFollow(source.runs.find((x) => x.model === r.model)?.id === r.id)
                void load(source, r, true)
              }}
              index={filter.index}
              step={step}
              toggle={toggle}
              playing={playing}
              zone={zone}
              setZone={setZone}
            />
          </>
        ) : (
          <div className="loading">{busy ? 'Loading network…' : 'Open a dataset to begin'}</div>
        )}
        {busy && <div className="busy" />}
        {error && !modal && (
          <button className="toast" onClick={() => setError('')}>
            {error} <X size={16} />
          </button>
        )}
      </main>
      {modal === 'scope' && info && (
        <ScopeDialog
          current={filter}
          info={info}
          close={close}
          apply={(s) => {
            void patch({ ...s, only: -1 })
            close()
            if (window.innerWidth <= 760) setCollapsed(true)
          }}
        />
      )}
      {modal === 'data' && (
        <Dialog title="Open data" close={close}>
          <h3>Standalone file</h3>
          <p>Read GeoParquet or GeoJSON locally in this browser. Files stay on your device.</p>
          <label className="primary upload">
            <Upload size={18} /> Choose file
            <input
              type="file"
              accept=".parquet,.geoparquet,.geojson,.json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void load({ file, url: '', runs: [] })
                e.target.value = ''
              }}
            />
          </label>
          <div className="samples">
            <a href="/example.parquet" download>
              Sample GeoParquet
            </a>
            <a href="/example.geojson" download>
              Sample GeoJSON
            </a>
          </div>
          <hr />
          <h3>Workflow catalogue</h3>
          <p>
            Follow a published analysis or forecast. The example includes synthetic Balanced v2 analyses
            and forecasts.
          </p>
          <input
            className="field"
            aria-label="Catalogue URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <label className="follow">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            Check for new runs every minute
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button disabled={busy} onClick={() => load(demo)}>
              Use demo data
            </button>
            <button disabled={busy || !url} className="primary" onClick={() => load(catalog(url))}>
              <Radio size={17} /> Connect
            </button>
          </div>
        </Dialog>
      )}
      {modal === 'help' && (
        <Dialog title="About StradaCast" close={close}>
          <p className="warning">
            <b>{isDemo ? 'Simulated demo. ' : 'Experimental data. '}</b>Do not use these results to
            direct maintenance, traffic or public warnings.
          </p>
          {info && (
            <>
              <h3>
                {info.model} · {shortDate(info.cycle, 'UTC', true)}
              </h3>
              <p>
                {info.source}
                <br />
                {info.networkVersion || info.network}
                <br />
                {info.statistic}
                {info.provenance && (
                  <>
                    <br />
                    {info.provenance.packageVersion && `StradaCast ${info.provenance.packageVersion} · `}
                    {info.provenance.engine} · {info.provenance.initialization}
                    <br />
                    {info.provenance.schema === 2
                      ? `${info.provenance.weatherCount} weather members × ${info.provenance.drawsPerMember} rotating draws from ${info.provenance.physicalCount} settings · ${info.trajectoryCount} trajectories`
                      : `${info.provenance.physicalCount} physical draws × ${info.provenance.weatherCount} weather members`}
                    <br />
                    {info.provenance.observationMode && (
                      <>
                        Road observation mode · {info.provenance.observationMode}
                        <br />
                      </>
                    )}
                    Native run {info.provenance.nativeId}
                  </>
                )}
              </p>
              <p>
                {info.size.toLocaleString('en-GB')} samples · {snap?.size.toLocaleString('en-GB')}{' '}
                selected · {snap?.km.toFixed(1)} km
                <br />
                Valid {info.times[filter.index]}
              </p>
            </>
          )}
          <h3>Physical products</h3>
          <p>
            Wet and subzero means at least 0.1 mm of liquid water with pavement below 0 °C in the same
            trajectory. Process layers show what happened during the preceding interval. Freezing rain
            contact is a model diagnostic. It does not identify the atmospheric temperature profile.
          </p>
          <p>
            Temperature spread is surface P90 minus P10. Snow is water equivalent. Probabilities are
            uncalibrated fractions. A control run varies physical assumptions under one weather member.
            The regional timing panel weights each segment by its own fraction at each time and reports
            the peak over time.
          </p>
          <h3>Time windows and regions</h3>
          <p>
            The slider selects the first forecast endpoint or last analysis endpoint. Windows use elapsed
            hours. A partial window ends at a data boundary or contains a gap. State uses the highest
            display priority across the window. Temperature uses the minimum. Other layers use the
            maximum, including peak instantaneous probability.
          </p>
          <p>
            Regions show the most extensive winter class where present, otherwise the most common valid
            class. Lengths refer to selected roads. Neighbours merge when the class and its share of the
            selection match within bands below 10%, 10–50% or at least 50%. Missing coverage stays
            separate. These are experimental model estimates.
          </p>
          <p>
            Warning-region geometry and names ©{' '}
            <a href="https://www.meteoswiss.admin.ch/services-and-publications/applications/hazards.html">
              MeteoSwiss
            </a>
            . Map boundaries are approximate. Single-canton views clip the display to the canton. Colour
            intensity shows the fraction of selected roads in that class.
          </p>
          <h3>Reading the map</h3>
          <p>
            Use the area selector for cantons or individual roads. Click a legend row to isolate a class.
            Shares use road length, or sample counts when point data is included. Dense map tiles show
            representative samples. Zoom in for detail.
          </p>
          <p>
            Priority ranks ice, mixed snow and ice, slush, snow, frost, standing water, wet, damp and
            dry. Ties favour higher ice probability, then colder surfaces. The list shows one sample per
            section name. Grey indicates unavailable data.
          </p>
          <p>
            Ice probability sums ice and mixed snow and ice among valid trajectories. A subzero surface
            alone does not establish ice. KENDA-driven road analyses are model estimates.
          </p>
          <h3>Map sources</h3>
          <p>
            Federal Office of Topography swisstopo · swissTLMRegio 2026 and swissBOUNDARIES3D 2026.
            Relief from Mapzen Terrain Tiles. Produced using Copernicus data and information funded by
            the European Union – EU-DEM layers. MapLibre GL JS.
          </p>
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
