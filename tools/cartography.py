"""Extract cartographic context and illustrative motorway sections from swissTLMRegio 2026."""

import glob
import gzip
import json
from pathlib import Path

import geopandas as gp
import numpy as np
import shapely as sh
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely.ops import substring


def read(layer):
    return gp.read_file(".build/" + layer + ".shp")


def write(name, obj):
    Path(".build/" + name).write_text(
        json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    )


def base(table, metres, columns=[]):
    t = table[["geometry", *columns]].copy()
    t.geometry = t.simplify(metres)
    return json.loads(t.to_crs(4326).to_json(drop_id=True))["features"]


c = gp.read_file(
    glob.glob(".build/swiss*.gpkg")[0], layer="tlm_kantonsgebiet"
).sort_values("kantonsnummer")
c.geometry = c.force_2d()
c["code"] = (
    "ZH BE LU UR SZ OW NW GL ZG FR SO BS BL SH AR AI SG GR AG TG TI VD VS NE GE JU".split()
)
l = read("Lake")
r = read("FlowingWater")
town = read("NamedLocation")
town = town[town.OBJVAL.str.contains("Ortschaft")].copy()
town["name"] = town.NAMN1
town["rank"] = town.OBJVAL.map(
    {
        "HOrtschaft3": 1,
        "HOrtschaft2": 2,
        "HOrtschaft1": 3,
        "GOrtschaft": 4,
        "KOrtschaft": 5,
        "MOrtschaft": 6,
    }
)
town.loc[
    town.name.isin(
        [
            "Chur",
            "Lugano",
            "Bellinzona",
            "Sion",
            "Luzern",
            "St. Gallen",
            "Lausanne",
            "Genève",
            "Basel",
            "Bern",
            "Zürich",
        ]
    ),
    "rank",
] = 1
town.loc[
    town.name.isin(
        [
            "Interlaken",
            "Thun",
            "Fribourg",
            "Biel/Bienne",
            "Neuchâtel",
            "Davos",
            "Schaffhausen",
            "Montreux",
            "Brig",
            "Locarno",
            "Andermatt",
            "Sarnen",
            "Schwyz",
            "Altdorf",
            "Glarus",
            "Sargans",
            "Disentis/Mustér",
            "Airolo",
            "St. Moritz",
            "Zug",
            "Martigny",
            "Sierre",
            "Olten",
            "Aarau",
            "Solothurn",
            "Delémont",
            "Jura",
            "Thusis",
            "Spiez",
            "Visp",
            "Rapperswil",
            "Appenzell",
            "Meiringen",
            "Vaduz",
            "Kreuzlingen",
            "Walenstadt",
            "Biasca",
            "Samedan",
            "San Bernardino",
        ]
    ),
    "rank",
] = 2
for name, features in [
    ("lakes", base(l[l.area > 95000], 38)),
    ("rivers", base(r[r.KLASSE <= 4], 90)),
    ("cantons", base(c, 50, ["code", "name"])),
    ("towns", base(town[town["rank"] <= 6].sort_values("rank"), 0, ["name", "rank"])),
]:
    write(name + ".geojson", dict(type="FeatureCollection", features=features))
# Approximate motorway designations for demonstration only. Assign the nearest guide.
guides = {
    "A1": [
        (6.1, 46.18),
        (6.2, 46.3),
        (6.52, 46.54),
        (6.56, 46.77),
        (6.9, 46.84),
        (7.14, 46.92),
        (7.44, 46.96),
        (7.58, 47.10),
        (7.66, 47.21),
        (7.86, 47.31),
        (8.2, 47.39),
        (8.4, 47.43),
        (8.59, 47.41),
        (8.71, 47.52),
        (8.79, 47.49),
        (9.37, 47.43),
        (9.64, 47.48),
    ],
    "A2": [
        (7.59, 47.57),
        (7.71, 47.52),
        (7.82, 47.35),
        (7.97, 47.28),
        (8.09, 47.18),
        (8.28, 47.04),
        (8.33, 46.97),
        (8.52, 46.97),
        (8.62, 46.87),
        (8.64, 46.65),
        (8.61, 46.52),
        (8.82, 46.4),
        (8.99, 46.35),
        (9.02, 46.19),
        (8.91, 46.02),
        (9.01, 45.82),
    ],
    "A3": [
        (7.72, 47.53),
        (8.05, 47.54),
        (8.22, 47.46),
        (8.36, 47.41),
        (8.5, 47.33),
        (8.82, 47.18),
        (9.1, 47.13),
        (9.45, 47.05),
    ],
    "A4": [
        (8.63, 47.77),
        (8.69, 47.54),
        (8.76, 47.5),
        (8.49, 47.37),
        (8.43, 47.18),
        (8.54, 47.1),
        (8.65, 47.02),
        (8.62, 46.9),
    ],
    "A5": [(6.61, 46.8), (6.94, 46.99), (7.26, 47.15), (7.59, 47.2)],
    "A6": [(7.26, 47.14), (7.48, 46.93), (7.6, 46.75), (7.64, 46.68), (7.68, 46.62)],
    "A7": [(8.79, 47.54), (8.93, 47.56), (9.15, 47.66)],
    "A8": [
        (7.65, 46.68),
        (7.87, 46.68),
        (8.06, 46.75),
        (8.16, 46.76),
        (8.24, 46.86),
        (8.29, 46.97),
    ],
    "A9": [
        (6.35, 46.72),
        (6.63, 46.55),
        (6.9, 46.45),
        (6.96, 46.31),
        (7.05, 46.11),
        (7.37, 46.22),
        (7.65, 46.3),
        (8, 46.31),
        (8.05, 46.17),
    ],
    "A12": [(6.9, 46.47), (7.12, 46.78), (7.42, 46.95)],
    "A13": [
        (8.79, 46.17),
        (9.05, 46.24),
        (9.23, 46.42),
        (9.18, 46.55),
        (9.42, 46.68),
        (9.42, 46.83),
        (9.55, 46.91),
        (9.47, 47.06),
        (9.58, 47.35),
        (9.65, 47.48),
    ],
    "A14": [(8.29, 47.07), (8.42, 47.17)],
    "A15": [(8.58, 47.4), (8.76, 47.32), (8.83, 47.19)],
    "A16": [(6.96, 47.5), (7.34, 47.37), (7.37, 47.22), (7.24, 47.16)],
    "A18": [(7.60, 47.54), (7.57, 47.45)],
    "A28": [(9.55, 46.97), (9.88, 46.87)],
}
transform = Transformer.from_crs(4326, 2056, always_xy=True).transform
inv = Transformer.from_crs(2056, 4326, always_xy=True).transform
routes = [sh.LineString([transform(*p) for p in path]) for path in guides.values()]
roads = read("Road")
import networkx as nx

# Add connecting roads across the Alps and through Appenzell.
graph = nx.Graph()
for road in roads[
    roads.OBJVAL.isin(
        ["HauptStrAB6", "HauptStrAB4", "Autobahn", "Autostr", "VerbindStr6"]
    )
].itertuples():
    line = road.geometry
    if line.geom_type == "LineString":
        graph.add_edge(
            line.coords[0],
            line.coords[-1],
            weight=line.length * (3 if road.OBJVAL == "VerbindStr6" else 1),
            line=line,
            kind=road.OBJVAL,
            mask=road.CONSTRUCT in ["Tunnel", "Galerie"],
        )
nodes = list(max(nx.connected_components(graph), key=len))
tree = cKDTree(nodes)
extra = {}
for code, name, points in [
    (
        "H19",
        "Oberalp Pass",
        [(8, 46.32), (8.35, 46.53), (8.59, 46.63), (8.86, 46.7), (9.41, 46.83)],
    ),
    ("H13", "Appenzell", [(9.37, 47.42), (9.41, 47.33), (9.54, 47.38)]),
    ("H8", "Brünig Pass", [(8.09, 46.74), (8.155, 46.76), (8.21, 46.82)]),
    ("H9", "Simplon Pass", [(7.98, 46.32), (8.03, 46.25), (8.14, 46.2)]),
    (
        "H28",
        "Flüela Pass",
        [(9.55, 46.96), (9.84, 46.81), (10.08, 46.75), (10.42, 46.86)],
    ),
    (
        "H3",
        "Julier Pass",
        [(9.44, 46.66), (9.73, 46.47), (9.84, 46.49), (10.08, 46.75)],
    ),
    ("H9", "Rhône Valley", [(7.53, 46.29), (7.98, 46.32)]),
    ("H21", "Great St Bernard", [(7.07, 46.11), (7.17, 45.86)]),
    ("H2", "Axenstrasse", [(8.65, 47.0), (8.63, 46.88)]),
    ("H8", "Lake Brienz", [(7.78, 46.66), (8.06, 46.75)]),
]:
    stops = [nodes[tree.query(transform(*p))[1]] for p in points]
    for a, b in zip(stops, stops[1:]):
        path = nx.shortest_path(graph, a, b, weight="weight")
        for x, y in zip(path, path[1:]):
            edge = graph[x][y]
            if edge["kind"] not in ("Autobahn", "Autostr"):
                extra[edge["line"]] = (code, name, edge["mask"])
roads = roads[
    roads.OBJVAL.isin(["Autobahn", "Autostr", "Autob_Ri"]) & (roads.UNDERCONST == 0)
]
segments = []
attrs = []
for line, attr in [
    *zip(
        roads.geometry,
        [(None, None, m) for m in roads.CONSTRUCT.isin(["Tunnel", "Galerie"])],
    ),
    *extra.items(),
]:
    for part in sh.get_parts(line):
        if part.length < 4:
            continue
        for start in range(0, int(part.length), 2100):
            attrs.append(attr)
            segments.append(substring(part, start, min(start + 2100, part.length)))
mid = sh.line_interpolate_point(segments, 0.5, normalized=True)
ci = sh.STRtree(c.geometry).query(mid, predicate="within")
town = town[town["rank"] <= 4]
nearest = cKDTree(sh.get_coordinates(town.geometry)).query(sh.get_coordinates(mid))[1]
ri = sh.STRtree(routes).nearest(mid)
dem = np.load(".build/dem.npy")
out = []
for i, j in zip(*ci):
    g = segments[i].simplify(18)
    lon, lat = inv(mid[i].x, mid[i].y)
    code = list(guides)[ri[i]]
    name = town.name.iloc[nearest[i]]
    if 9.12 < lon < 9.3 and 46.4 < lat < 46.6:
        code, name = "A13", "San Bernardino"
    if 8.48 < lon < 8.68 and 46.49 < lat < 46.68:
        code, name = "A2", "Gotthard"
    if 8.08 < lon < 8.21 and 46.74 < lat < 46.82:
        code, name = "A8", "Brünig Pass"
    if 7.94 < lon < 8.15 and 46.12 < lat < 46.31:
        code, name = "A9", "Simplon Pass"
    if attrs[i][0]:
        code, name = attrs[i][:2]
    if code == "H19" and lon < 8.59:
        name = "Furka Pass" if lon > 8.29 else "Goms"
    if code == "H19" and lon > 8.86:
        name = "Surselva"
    if code == "H28" and lon > 10.12:
        name = "Engadin"
    if 7.12 < lon < 7.24 and lat < 46.05:
        code, name = "H21", "Great St Bernard"
    h = dem[
        int((256 * (1 - np.arcsinh(np.tan(np.deg2rad(lat))) / np.pi) - 176) * 256),
        int(((lon + 180) / 360 * 512 - 261) * 256),
    ]
    path = np.round(np.array(inv(*g.xy)).T, 5).tolist()
    out.append(
        [
            code,
            name,
            c.code.iloc[j],
            round(float(h)),
            round(g.length),
            path,
            bool(attrs[i][2]),
        ]
    )
with gzip.open("public/motorways.bin", "wt") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
print(len(out), len(set(a[2] for a in out)))
