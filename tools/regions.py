"""Build the small offline warning-region basemap from MeteoSwiss map data.

Run from the viewer checkout with its Python and npm dependencies installed.
Only public boundary coordinates, numeric IDs and English place names are used.
"""

import json
import re
import subprocess
from pathlib import Path
from collections import defaultdict
from urllib.request import urlopen

import shapely as sh

BASE = "https://www.meteoswiss.admin.ch/static/"


def asset(filename):
    with urlopen(BASE + filename, timeout=30) as response:
        return response.read().decode()


def build():
    # Pinned data snapshot from the MeteoSwiss Hazards map, December 2026.
    data, _ = json.JSONDecoder().raw_decode(
        asset("6377.65a7dd9c.js").split("JSON.parse('", 1)[1]
    )
    labels = dict(
        re.findall(
            r'METEO_REGION_(\d+):\{[^}]*?en:"([^"]+)"', asset("1843.757336da.js")
        )
    )
    parts = defaultdict(list)
    for cell in data["regions"].values():
        ring = []
        for ref in cell["segments"]:
            path = data["segments"][abs(ref) - 1]
            if ref < 0:
                path = path[::-1]
            if ring and ring[-1] != path[0]:
                raise ValueError("Broken region boundary")
            ring.extend(path[1:] if ring else path)
        if ring[0] != ring[-1]:
            raise ValueError("Unclosed region")
        parts[cell["properties"]["METEO_REGION_ID"]].append(sh.Polygon(ring))
    # Rounded map coordinates can make narrow slivers cross. Polygonize
    # shared edges once and assign each face to a single enclosing cell.
    cells = [g for group in parts.values() for g in group]
    codes = [k for k, group in parts.items() for g in group]
    tree = sh.STRtree(cells)
    parts = defaultdict(list)
    faces = sh.polygonize([sh.node(sh.MultiLineString([g.exterior for g in cells]))])
    for face in faces.geoms:
        indices = tree.query(face.representative_point(), predicate="within")
        if len(indices):
            parts[codes[min(indices)]].append(face)
    features = []
    for code in sorted(parts):
        geom = sh.coverage_union_all(parts[code])
        if not geom.is_valid or geom.is_empty:
            raise ValueError(code)
        features.append(
            dict(
                type="Feature",
                id=int(code),
                properties={"name": labels[code]},
                geometry=json.loads(sh.to_geojson(geom)),
            )
        )
    if len(features) != 159:
        raise ValueError("Check the new MeteoSwiss region definition")
    # Keep full geography for point assignment. Pre-clip each canton separately
    # so a few metres on one side of a pass cannot color the entire next valley.
    sets = {"regions": dict(type="FeatureCollection", features=features)}
    for region in json.loads(Path("tools/cantons.geojson").read_text())["features"]:
        code = region["properties"]["code"]
        canton = sh.make_valid(sh.from_geojson(json.dumps(region["geometry"])))
        subset = []
        for f in features:
            area = sh.from_geojson(json.dumps(f["geometry"]))
            clipped = area.intersection(canton)
            if clipped.area:
                polygons = [
                    g for g in sh.get_parts(clipped) if g.geom_type == "Polygon"
                ]
                subset.append(
                    dict(
                        f, geometry=json.loads(sh.to_geojson(sh.MultiPolygon(polygons)))
                    )
                )
        sets[code] = dict(type="FeatureCollection", features=subset)
    subprocess.run(
        [
            "node",
            "-e",
            """
        const {topology} = require('topojson-server'), fs = require('node:fs')
        const regions = JSON.parse(fs.readFileSync(0,'utf8'))
        const topo = Object.fromEntries(Object.entries(regions).map(([key,value])=>
            [key,topology({regions:value},1000000)]))
        fs.writeFileSync('src/regions.json', JSON.stringify(topo))
        """,
        ],
        input=json.dumps(sets).encode(),
        check=True,
    )


if __name__ == "__main__":
    build()
