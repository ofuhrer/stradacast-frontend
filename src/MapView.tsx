import { Protocol } from 'pmtiles'
import mapWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { setWorkerUrl } from 'maplibre-gl'
import type * as GeoJSON from 'geojson'
import { useEffect, useRef, useState } from 'react'
import {
  Map,
  Marker,
  addProtocol,
  type VectorTileSource,
  type ExpressionSpecification,
  type StyleSpecification,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Maximize, Plus, Minus, Layers } from 'lucide-react'
import corners from './corners.json'
import { engine } from './client'
import { palettes, type Row, type Snapshot, type Pair } from './model'

setWorkerUrl(mapWorker)
addProtocol('pmtiles', new Protocol().tile)
addProtocol('strada', async ({ url }) => {
  const [rev, z, x, y] = url.slice('strada://'.length).split('/').map(Number)
  return { data: await engine.tile(rev, z, x, y) }
})
const tiles = (rev: number) => ['strada://' + rev + '/{z}/{x}/{y}']
const labels: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: (
    [
      ['A1', 7.66, 47.214],
      ['A1', 8.408, 47.42],
      ['A1', 9.02, 47.462],
      ['A1', 6.56, 46.71],
      ['A2', 8.11, 47.158],
      ['A2', 8.617, 46.814],
      ['A2', 8.939, 46.025],
      ['A3', 9.045, 47.13],
      ['A4', 8.684, 47.63],
      ['A5', 7.044, 47.034],
      ['A6', 7.555, 46.821],
      ['A8', 7.94, 46.706],
      ['A9', 7.242, 46.188],
      ['A9', 6.928, 46.356],
      ['A12', 7.008, 46.637],
      ['A13', 9.41, 46.7],
      ['A13', 9.518, 47.179],
      ['A16', 7.234, 47.396],
    ] as [string, number, number][]
  ).map(([name, x, y]) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [x, y] },
    properties: { name },
  })),
}
function roadWidth(casing: boolean, dense: boolean): ExpressionSpecification {
  return dense
    ? [
        'interpolate',
        ['linear'],
        ['zoom'],
        6,
        casing ? 1.2 : 0.7,
        11,
        casing ? 2 : 1.3,
        14,
        casing ? 5 : 3.5,
        17,
        casing ? 11 : 8,
      ]
    : [
        'interpolate',
        ['linear'],
        ['zoom'],
        5,
        casing ? 3 : 1.5,
        8,
        casing ? 6 : 3.7,
        12,
        casing ? 10 : 7,
      ]
}

function style(): StyleSpecification {
  return {
    version: 8,
    sources: {
      relief: { type: 'image', url: '/relief.jpg', coordinates: corners as [Pair, Pair, Pair, Pair] },
      context: { type: 'vector', url: 'pmtiles://' + location.origin + '/context.pmtiles' },
      roads: { type: 'vector', tiles: tiles(0), minzoom: 4, maxzoom: 14 },
      areas: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0 },
      shields: { type: 'geojson', data: labels },
    },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': '#edf4f9' } },
      {
        id: 'relief',
        type: 'raster',
        source: 'relief',
        paint: {
          'raster-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.45, 11, 0.26, 14, 0.08],
          'raster-brightness-min': 0.22,
          'raster-fade-duration': 0,
        },
      },
      {
        id: 'boundaries',
        type: 'line',
        source: 'context',
        'source-layer': 'cantons',
        paint: { 'line-color': '#ffffff', 'line-width': 1.65, 'line-opacity': 0.94 },
      },
      {
        id: 'focus',
        type: 'line',
        source: 'context',
        'source-layer': 'cantons',
        filter: ['==', 'code', ''],
        paint: { 'line-color': '#384f87', 'line-width': 1.7, 'line-dasharray': [3, 2] },
      },
      {
        id: 'rivers',
        type: 'line',
        source: 'context',
        'source-layer': 'rivers',
        paint: {
          'line-color': '#80bdec',
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.65, 11, 1.8],
        },
      },
      {
        id: 'lakes',
        type: 'fill',
        source: 'context',
        'source-layer': 'lakes',
        paint: { 'fill-color': '#95cef8', 'fill-outline-color': '#76b8ec' },
      },
      {
        id: 'streets',
        source: 'context',
        'source-layer': 'context',
        type: 'line',
        minzoom: 9,
        paint: {
          'line-color': '#98a6b5',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 11, 0.64],
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 13, 1.6],
        },
      },
      {
        id: 'area-fill',
        type: 'fill',
        source: 'areas',
        paint: { 'fill-opacity': ['get', 'alpha'], 'fill-color': '#7990ae' },
      },
      {
        id: 'area-border',
        type: 'line',
        source: 'areas',
        paint: { 'line-color': '#ffffff', 'line-width': 1.7 },
      },
      {
        id: 'area-active',
        type: 'line',
        source: 'areas',
        filter: ['==', ['id'], -1],
        paint: { 'line-color': '#172954', 'line-width': 3 },
      },
      ...['casing', 'route', 'hit'].map((id, i) => ({
        id,
        type: 'line' as const,
        source: 'roads',
        'source-layer': 'roads',
        layout: { 'line-join': 'round' as const, 'line-cap': 'round' as const },
        paint: {
          'line-width': i === 2 ? 17 : roadWidth(i === 0, false),
          'line-color': '#fff',
          'line-opacity': i === 2 ? 0 : 1,
        },
      })),
      {
        id: 'points',
        source: 'roads',
        'source-layer': 'roads',
        type: 'circle',
        filter: ['==', '$type', 'Point'],
        paint: { 'circle-radius': 7, 'circle-stroke-width': 2, 'circle-stroke-color': 'white' },
      },
      {
        id: 'towns',
        source: 'context',
        'source-layer': 'towns',
        type: 'symbol',
        filter: ['<=', ['get', 'rank'], ['step', ['zoom'], 2, 7, 3, 10, 4, 11, 6]],
        layout: {
          'symbol-sort-key': ['get', 'rank'],
          'text-field': ['get', 'name'],
          'text-font': ['Arial Bold'],
          'text-size': [
            'step',
            ['zoom'],
            ['match', ['get', 'rank'], 1, 17, 2, 12, 3, 11, 0],
            8,
            ['match', ['get', 'rank'], 1, 19, 2, 13, 3, 12, 0],
            9.6,
            ['match', ['get', 'rank'], 1, 21, 2, 16, 3, 14, 4, 12, 0],
            11,
            ['match', ['get', 'rank'], 1, 22, 2, 18, 3, 16, 4, 14, 12],
          ],
          'text-anchor': 'bottom-left',
          'text-offset': [0.22, -0.03],
          'text-padding': 7,
        },
        paint: { 'text-color': '#10182a', 'text-halo-color': '#fff', 'text-halo-width': 2 },
      },
      {
        id: 'dots',
        source: 'context',
        'source-layer': 'towns',
        type: 'circle',
        filter: ['<=', 'rank', 2],
        paint: {
          'circle-radius': ['match', ['get', 'rank'], 1, 4, 2.2],
          'circle-color': '#121927',
          'circle-stroke-color': 'white',
          'circle-stroke-width': 1.4,
        },
      },
      {
        id: 'shields',
        type: 'symbol',
        source: 'shields',
        layout: {
          'text-field': ['get', 'name'],
          'text-size': 11,
          'text-font': ['Arial Bold'],
          'text-padding': 6,
          'icon-image': 'shield',
          'icon-text-fit': 'both',
          'icon-text-fit-padding': [2, 4, 2, 4],
        },
        paint: { 'text-color': '#131c27' },
      },
    ],
  }
}
export function MapView({
  snap,
  layer,
  scopeKey,
  zone,
  selected,
  onPick,
  area,
  onArea,
  hidden,
  demo,
  help,
}: {
  snap?: Snapshot
  layer: number
  scopeKey: string
  zone: string
  selected: Row | null
  area?: number
  onArea: (id: number) => void
  onPick: (i: number) => void
  hidden: boolean
  demo: boolean
  help: () => void
}) {
  const node = useRef<HTMLDivElement>(null),
    [map, setMap] = useState<Map>(),
    [options, setOptions] = useState(false),
    [visible, setVisible] = useState([true, true, true, true]),
    [error, setError] = useState('')
  const pick = useRef(onPick)
  pick.current = onPick
  const regionPick = useRef(onArea)
  regionPick.current = onArea
  const last = useRef('')
  useEffect(() => {
    const m = new Map({
      container: node.current!,
      style: style(),
      center: [7.7, 46.83],
      zoom: 7.65,
      minZoom: 5,
      maxZoom: 16,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      renderWorldCopies: false,
    })
    m.touchZoomRotate.disableRotation()
    const resize = new ResizeObserver(() => m.resize())
    resize.observe(node.current!)
    m.on('error', (e) => {
      console.error(e.error.message)
      setError('Some map data could not be displayed.')
    })
    const c = document.createElement('canvas')
    c.width = 60
    c.height = 36
    const ctx = c.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.strokeStyle = '#4e5863'
    ctx.lineWidth = 2.2
    ctx.beginPath()
    ctx.roundRect(1, 1, 58, 34, 7)
    ctx.fill()
    ctx.stroke()
    m.setMissingStyleImageResolver((id) => {
      if (id === 'shield' && !m.hasImage(id))
        m.addImage(id, ctx.getImageData(0, 0, 60, 36), { pixelRatio: 2 })
    })
    m.on('load', () => setMap(m))
    m.on('mousemove', (e) => {
      m.getCanvas().style.cursor = m.queryRenderedFeatures(e.point, {
        layers: ['hit', 'points', 'area-fill'],
      }).length
        ? 'pointer'
        : ''
    })
    m.on('click', (e) => {
      const f = m.queryRenderedFeatures(e.point, { layers: ['hit', 'points', 'area-fill'] })[0]
      if (f?.id != null) {
        if (f.layer.id === 'area-fill') regionPick.current(+f.id)
        else pick.current(+f.id)
      }
      setOptions(false)
    })
    return () => {
      resize.disconnect()
      m.remove()
    }
  }, [])
  const fit = (home = false) => {
    if (!map || !snap?.size) return
    const w = map.getContainer().clientWidth,
      h = map.getContainer().clientHeight
    const mobile = w <= 760
    if (demo && home && !zone && !scopeKey.includes('|roads:')) {
      map.jumpTo({
        center: [mobile ? 8.18 : 7.88, 46.85],
        zoom: Math.min(Math.log2(w / 1300), Math.log2(h / 770)) + (mobile ? 8.35 : 7.73),
      })
      return
    }
    map.fitBounds(snap.bounds, {
      padding: {
        top: Math.min(95, h * 0.18),
        left: mobile ? 30 : 342,
        right: mobile ? 30 : 70,
        bottom: Math.min(135, h * 0.3),
      },
      maxZoom: 13,
      duration: 350,
    })
  }
  useEffect(() => {
    if (!map || !snap) return
    const expr: ExpressionSpecification = [
      'match',
      ['get', 'b'],
      ...palettes[layer].flatMap((s, i) => [i, s]),
      '#888',
    ] as unknown as ExpressionSpecification
    const regional = !!snap.districts
    for (const id of ['route', 'casing', 'hit', 'points'])
      map.setLayoutProperty(id, 'visibility', regional ? 'none' : 'visible')
    for (const id of ['area-fill', 'area-border', 'area-active'])
      map.setLayoutProperty(id, 'visibility', regional ? 'visible' : 'none')
    map.setPaintProperty('area-fill', 'fill-color', expr)
    if (regional)
      (map.getSource('areas') as import('maplibre-gl').GeoJSONSource).setData(snap.districts!.map)
    map.setPaintProperty('route', 'line-color', expr)
    map.setPaintProperty('points', 'circle-color', expr)
    map.setFilter('focus', ['==', 'code', zone])
    if (!regional) (map.getSource('roads') as VectorTileSource).setTiles(tiles(snap.revision))
    if (last.current !== scopeKey && snap.size) {
      const dense = snap.size > 10000
      map.setPaintProperty('casing', 'line-width', roadWidth(true, dense))
      map.setPaintProperty('route', 'line-width', roadWidth(false, dense))
      last.current = scopeKey
      fit(true)
    }
  }, [map, snap])
  useEffect(() => {
    map?.setFilter('area-active', ['==', ['id'], area ?? -1])
  }, [map, area])
  useEffect(() => {
    if (!map) return
    for (const [i, ids] of [['relief'], ['boundaries'], ['towns', 'dots'], ['streets']].entries())
      for (const id of ids) map.setLayoutProperty(id, 'visibility', visible[i] ? 'visible' : 'none')
    map.setLayoutProperty(
      'shields',
      'visibility',
      demo && !snap?.districts && visible[2] ? 'visible' : 'none',
    )
  }, [map, visible, demo, snap?.districts])
  useEffect(() => {
    if (!map || !selected) return
    const el = document.createElement('span')
    el.className = 'marker'
    const marker = new Marker({ element: el }).setLngLat(selected.point).addTo(map)
    const mobile = window.innerWidth <= 760
    map.easeTo({
      center: selected.point,
      zoom: Math.max(map.getZoom(), 10),
      offset: mobile ? [0, 75] : [140, -35],
      duration: 450,
    })
    return () => {
      marker.remove()
    }
  }, [map, selected?.id])
  return (
    <div className="atlas" style={{ visibility: hidden ? 'hidden' : 'visible' }}>
      <div className="canvas" ref={node} />
      <button className="layers shadow" onClick={() => setOptions(!options)} aria-label="Map layers">
        <Layers />
      </button>
      {options && (
        <div className="options shadow">
          {['Terrain relief', 'Canton borders', 'Place labels', 'Local roads'].map((s, i) => (
            <label key={s}>
              <input
                type="checkbox"
                checked={visible[i]}
                onChange={() => setVisible(visible.map((v, j) => (i === j ? !v : v)))}
              />
              {s}
            </label>
          ))}
        </div>
      )}
      <div className="zoom">
        <div className="shadow">
          <button aria-label="Zoom in" onClick={() => map?.zoomIn()}>
            <Plus />
          </button>
          <button aria-label="Zoom out" onClick={() => map?.zoomOut()}>
            <Minus />
          </button>
        </div>
        <button className="shadow" aria-label="Fit network" onClick={() => fit()}>
          <Maximize size={19} />
        </button>
      </div>
      {error && <div className="toast">{error}</div>}
      <button className="credit" onClick={help}>
        {snap?.districts ? 'Regions © MeteoSwiss · ' : ''}swisstopo · EU-DEM · MapLibre
      </button>
    </div>
  )
}
