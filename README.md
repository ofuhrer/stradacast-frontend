# StradaCast viewer

A local-first map and table for experimental road weather in Switzerland. This is an independent React and TypeScript project. It can read files without a model installation, HPC access, API key or external tile service.

**Research use only.** The demo uses invented conditions. The StradaCast forecasts remain experimental. Do not direct maintenance, traffic or public warnings from this viewer.

## Start

With Node 26 and npm 11, run the following from this folder.

```sh
npm ci
npm run dev -- --host 127.0.0.1 --port 5178
```

Open [the map](http://127.0.0.1:5178/). The initial scene uses 4,325 illustrative sections across all 26 cantons. It covers selected roads and passes. Route labels, elevations and simulated weather are approximate. The fit button shows the complete loaded extent.

- Choose **Switzerland** to select a canton or combine roads across the country. The default includes the complete supplied network. The viewer does not infer unprovided roads.
- Choose **Road state** to switch to surface temperature or the probability of ice. Click a legend entry to isolate it. Shares use the entire selection, including unsupported samples, weighted by road length. Datasets with point locations use counts.
- Click a road, priority row or table record for one sample and its time series. The priority list uses one sample per section name. It ranks display states by a UI convention and breaks ties with a combination of ice probability and lower temperature. The filter icon also offers individual rankings. These are inspection aids without intervention thresholds.
- Switch runs at bottom left. The timeline selects actual valid endpoints. Click the time zone to switch between UTC and Zurich civil time. Cycle times stay in UTC.
- Under **Open data**, choose a local file or connect to a catalogue URL. The help button shows provenance, selected length, valid time, temperature statistic and coverage.

[Open the bundled 2.3 catalogue](http://127.0.0.1:5178/?feed=/continuous/catalog.json) to inspect a different example. This is an actual synthetic model run using the StradaCast continuous tutorial. A deterministic input stands in for KENDA. It contains three analysis checkpoints and ICON-CH1-EPS and ICON-CH2-EPS forks at hours one and three. The middle hour has no forecast. A separate [eight-step offline example](http://127.0.0.1:5178/?feed=/sample-feed/catalog.json) is available [as GeoParquet](public/sample-feed/offline.parquet).

## Windows, regions and road meteograms

**Roads** and **Regions** share the time slider, metric and road selection. Select 1, 3, 6, 12 or 24 hours anywhere in a run. Subhourly runs also offer individual endpoints. Forecast windows start at the selected endpoint and exclude the endpoint one window later. Analysis windows end at the selected endpoint and look backwards. A day is 24 elapsed hours. Labels show the first and last included times. Gaps or truncated windows are marked partial.

Each road shows its highest priority state, minimum surface temperature, minimum trajectory count and peak values for probabilities, stores and simultaneous P90 minus P10 spread. A peak probability describes one endpoint. It does not estimate the probability of ever exceeding a threshold during the window. Missing inputs propagate separately for each field.

**Regions** uses the 159 METEO_REGION_ID areas from the public [MeteoSwiss hazards map](https://www.meteoswiss.admin.ch/services-and-publications/applications/hazards.html). The colours are experimental StradaCast estimates, independent of official warnings. The offline TopoJSON contains shared borders and versions clipped to individual cantons. To rebuild, run `python tools/regions.py` with Shapely and the npm dependencies installed. This uses public boundary coordinates and English names from the December 2026 map assets and swisstopo canton boundaries. The source asset URLs can change. Rounded borders and assignment by segment midpoint or middle vertex are approximate. Use short segments near borders.

- The state colour shows the most extensive winter class present, otherwise the most extensive known state. Other layers show the most extensive valid bin. Shares use the selected road length including missing coverage, or sample counts for points.
- **Merge** joins neighbours sharing a boundary when both the class and affected share band match. The bands are below 10%, 10% to below 50%, and at least 50%. Unknown areas stay separate. Select an area for its component regions and full breakdown.
- **Compare hazard timing** sums road length times trajectory fraction independently at each endpoint. It reports peak expected extent, first occurrence, positive endpoints and elevation range at peak when available. The comparison uses compatible runs with matching network, mode and valid times. Each process is evaluated independently and extents can overlap.
- **Inspect a road** opens a representative road in the displayed class. **Road meteogram** shows available temperature quantiles, pavement layers, stores, precipitation, energy fluxes and process probabilities at native times. Compatible earlier analysis history is attached from the catalogue. Standalone files show the data in that file.

Optional metadata `productSchema` set to 1 and `products` declare additional numeric columns. See [the field list](src/products.ts) and [native mappings](tools/products.py). GeoParquet uses the same time suffixes as the base fields. Arrow histories carry the full set while frames carry only map and briefing products. Legacy files remain usable. Light runs sample physical uncertainty under one weather trajectory. Their fractions do not represent spread across weather ensemble members.

## Export and workflow integration

[System architecture](https://github.com/ofuhrer/stradacast/blob/main/docs/guide/system.md) · [Core](https://github.com/ofuhrer/stradacast) · [Optional workflow](https://github.com/ofuhrer/stradacast-workflow)

The standalone reader runs entirely in the browser. The optional Python exporter currently lives in this repository. The planned split puts portable writing in the core and operational catalogue updates in the workflow. Neither is needed to open an existing file.

The publisher targets [StradaCast v2.3.0](https://github.com/ofuhrer/stradacast/tree/v2.3.0), forecast schema 2, classification 1. It reads completed publications without changing them. Keep each independently updated network or scenario in a distinct catalogue. Use a persistent directory outside the application build for production data. Examples below use an ignored local directory.

Install the optional Python tooling in a separate environment for forecast exports.

```sh
uv venv --python 3.12
uv pip install -r tools/requirements.txt
.venv/bin/python tools/publish.py /data/runs /data/networks public/feed \
  --labels /data/road-labels.csv --boundaries /data/swissBOUNDARIES3D.gpkg \
  --standalone /data/roads.parquet
```

All three flags are optional. Run the command after each completed forecast. Pass an immutable run directory or a root with CURRENT. The publisher pins CURRENT once, verifies the registered checksums, matches network_version, checks the masks and locates samples using road ID, clipped offset and distance. It validates the interpolation against the sample position. Line geometry uses the two sample interval endpoints, so tight bends within an interval are approximated. Point networks also work. The bundled canton polygons are simplified at 50 m. Use the full GeoPackage for boundary decisions. Canton assignment is by sample midpoint. Supply a CSV with unique `road_id,road,name` to group source UUIDs into route numbers and named sections. Without that lookup the original identifiers and category are available.

Use the probabilistic profile or export the complete road ensemble with state and surface_temperature. The publisher prefers existing state summaries, including valid counts. It selects median surface temperature if available, otherwise mean. The full-member fallback pools physical and weather trajectories equally, ignores unknown states, chooses the higher state code on a tie and computes mean surface temperature. Partial member exports without summaries and compact-only products cannot reconstruct the map. The probability of ice is the fraction of valid states in classes 8 and 9. Unavailable and masked samples never become dry.

### Deterministic analysis

Use the Python environment of a matching StradaCast 2.3.0 installation to read a real AnalysisState directory. The publisher uses AnalysisState.blocks to check design, epoch, hash, geometry and supported rows. It calls the package classifier directly on the original double-precision stores, with the physical draws treated as equally weighted trajectories. Pass the **version directory** containing network.json. The --analysis flag declares that the external forcing was KENDA-CH1. Record the actual forcing release and attribution with --source.

```sh
/path/to/stradacast/.venv/bin/python -B tools/publish.py \
  /data/history/03 /data/networks/NETWORK_VERSION public/feed \
  --analysis --source "MeteoSwiss KENDA-CH1, INPUT_VERSION" \
  --earlier /data/history/01 --earlier /data/history/02
```

Omit --earlier for a single hourly checkpoint. Repeat it oldest first for a contiguous history. Reuse exactly the same road labels and boundaries as for the forecasts. The viewer automatically selects the last analysis endpoint and the first endpoint of a new forecast. The upstream workflow owns retrieval, model execution, scheduling, late arrivals, gap handling and retention. This project installs no jobs.

### Serving and updating

Open `/?feed=/feed/catalog.json` or use **Open data**. Serve the app at the site root using HTTP with byte range support for context.pmtiles. Serve .bin files as opaque bytes without setting Content-Encoding to gzip. Their inner gzip layer is decoded by the worker. Enable CORS for cross-origin feeds. Revalidate catalog.json and retain referenced immutable files for active readers. Use a trusted catalogue and appropriate access controls for unpublished data. Keep local run manifests, paths and source archives outside the served directory.

A POSIX file lock serializes atomic catalogue replacement after all frames are written. The catalogue is newest cycle first. A reader checks it every 60 seconds when following a feed. Choosing an older cycle pins it. Selecting the latest or reconnecting with updates enabled resumes polling. A failed refresh leaves the loaded frame visible. There is no automatic file deletion.

## Data paths

- **Standalone GeoParquet** uses Hyparquet in a worker to read WKB geometry, metadata and selected time columns directly from the browser File. No upload occurs. The sample history reads only its intersecting row group. [Example](public/example.parquet) and [generator](tools/example.py).
- **Workflow** uses dictionary-encoded, gzip-compressed Arrow IPC geometry, one frame per valid time and separate blocks of 1,024 sample histories. The geometry and spatial index are reused across compatible runs. The frame cache targets 64 MB of typed arrays, retaining between one and 48 frames in addition to active results and in-flight requests. The publisher processes bounded blocks and uses disk-backed temporary storage of approximately 11 base bytes plus four bytes per optional product per sample per time, alongside output files. Histories trade extra disk space for fast inspection.
- **Rendering** uses a Flatbush spatial index and generates MVT vector tiles on demand for MapLibre GL JS. Dense tiles above 16,000 candidate samples coalesce nearby samples by display-state priority. Zoom to inspect individual samples. Statistics and the paged table always use unreduced data. The local PMTiles basemap contains Swiss boundaries, settlements, rivers, lakes and contextual roads. The terrain image fades at high zoom.
- **Small GeoJSON** supports ad hoc interchange. The reader caps files at 50 MB and 8 million sample-times. [Example](public/example.geojson).

The browser holds the full geometry and index, including for a canton filtered from a larger network. Supply a smaller prepared subset on memory-constrained devices. General SQL joins belong upstream in this design. Rendering and selection need spatial queries, column projection and simple reductions, so a second in-browser SQL runtime is unnecessary.

### Standalone contract

A raw StradaCast samples.parquet contains geometry only. Use the publisher with --standalone for a single file containing both geometry and weather. For custom inputs, write GeoParquet with standard geo metadata, primary geometry encoded as WKB Point or LineString in CRS84, EPSG 4326 or EPSG 2056. Omitted CRS follows the GeoParquet default. Add file metadata under the key `stradacast` containing JSON with model, source, cycle and strictly increasing times. Use ISO timestamps including a time zone. The optional boolean analysis marks deterministic history.

Use one row per sample. The first time has unsuffixed fields. Append _1, _2 and so on for following times. Null means missing.

| Field | Meaning |
| --- | --- |
| state | Required integer code 0–9 |
| temperature | Surface temperature in °C |
| iceProbability | Fraction from 0 to 1 |
| count | Valid state trajectories |
| road, name, canton | Route ID, section label and two-letter canton code |
| elevation, length_m | Metres above sea level and sample weight in metres |
| supported, flags | False masks the row. Flag bits 0, 1 and 2 denote unsupported, uncertain mapping and incomplete exposure |

Codes in ascending order mean unknown, dry, damp, wet, standing water, snow, slush, frost, ice and mixed snow and ice. For GeoJSON use top-level properties for the same run metadata and per-feature arrays for state, temperature and iceProbability. Use longitude first in WGS84.

## Verification and limits

```sh
npm run build
npm test
sh tests/offline.sh /path/to/built/stradacast
```

The Playwright suite uses local Chrome. The optional offline integration test copies tutorial inputs into a temporary folder and compares native summaries with full-member reduction. The source tree and release workflow remain independent.

A local smoke measurement used 1,877,618 synthetic line segments, 10,000 route IDs, two time columns and randomly distributed values. In a warm Chrome session, selecting the 78 MiB GeoParquet file through Playwright took about 7.1 seconds to the new overview and 0.49 seconds to the second overview. The local Arrow catalogue took 0.74 and 0.21 seconds respectively. These single-run timings include file selection or catalogue fetch and UI updates, exclude final tile rendering and do not establish operational throughput. A live national run, remote latency and constrained field devices remain unverified.

## Sources

The Swiss context and demo geometry derive from Federal Office of Topography swisstopo [swissTLMRegio 2026](https://data.geo.admin.ch/ch.swisstopo.swisstlmregio/swisstlmregio_2026/swisstlmregio_2026_2056.shp.zip) and swissBOUNDARIES3D 2026-01. For cartographic rebuilds, place Road, Lake, FlowingWater and NamedLocation shapefiles with sidecars in .build using these short names, alongside the unpacked swissBOUNDARIES3D GeoPackage. Run tools/relief.py, tools/cartography.py and sh tools/context.sh with the Python tooling and GDAL including PMTiles support. Copy .build/cantons.geojson to tools/cantons.geojson if updating the publisher boundaries. The demo route guides and tunnel masks are illustrative.

Relief derives from [Mapzen Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Produced using Copernicus data and information funded by the European Union – EU-DEM layers. The bundled examples use synthetic weather. Preserve MeteoSwiss, swisstopo and other applicable attribution for actual runs.

## Refreshing bundled examples

Build the matching core checkout, then run `sh tools/fixtures.sh ../stradacast /tmp/stradacast-feeds`
with a new output directory. Replace the two bundled directories `public/continuous`
and `public/sample-feed` with the corresponding outputs. Run `npm run build`,
`npm test` and `sh tests/offline.sh ../stradacast`. These examples use synthetic
inputs only. Each regeneration creates new run IDs.

## Forecast provenance

The publisher reads 2.3.0 forecasts with provenance schema 1. Standalone and catalogue
records include the same provenance. They retain the native ID, engine,
initialization and physical and weather counts. Forecast records also retain
the package version, build digest, draw and weather labels, forcing
version, weights and interval. An observation mode identifies runs configured for measured updates,
nearby diagnostics or both. The viewer maps the native physical trajectories.
It does not substitute nearby estimates or calibrated temperatures. Sensor
identifiers and packet details stay outside the publication.
The help panel shows the engine and ensemble axes. Labelled weather identifies the
CH1 or CH2 layout separately from the weather source. An analysis carries its own
design and one deterministic weather path.

To test an installed example, run `stradacast demo valley` with the current core,
then export it from the viewer checkout.

```sh
.venv/bin/python tools/publish.py valley/runs valley/network .work/feed --standalone .work/valley.parquet
STRADACAST_EXAMPLE=.work/valley.parquet npm test
```

For rotating CH2, provenance schema 2 records `sampling=rotating-4-v1`,
`drawsPerMember=4` and the exact `weatherByDraw` groups. The 16 physical
settings span 84 equally weighted paths across 21 weather members. Use
`trajectoryCount` and per-row valid counts for the displayed fractions.
Re-export from the verified native summaries with this publisher. Older
viewers accept only Cartesian schema 1. The optional `--workers` argument
controls concurrency for independent Arrow frames and strips.
