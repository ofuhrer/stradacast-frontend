"""Build one Web Mercator relief texture from public Terrarium elevation tiles."""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from math import atan, degrees, pi, sinh
from pathlib import Path

import numpy as np
from PIL import Image

tiles = Path(".build/tiles")
tiles.mkdir(exist_ok=True, parents=True)


def dem(pair):
    x, y = pair
    f = tiles / f"{x}-{y}.png"
    if not f.exists():
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "3",
                f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/{x}/{y}.png",
                "-o",
                f,
            ],
            check=True,
        )
    r, g, b = np.asarray(Image.open(f), dtype=np.float32)[:, :, :3].transpose(2, 0, 1)
    return r * 256 + g + b / 256 - 32768


xs = range(261, 274)
ys = range(176, 185)
with ThreadPoolExecutor(6) as executor:
    grid = np.stack(list(executor.map(dem, [(x, y) for y in ys for x in xs])))
a = (
    grid.reshape(len(ys), len(xs), 256, 256)
    .transpose(0, 2, 1, 3)
    .reshape(len(ys) * 256, -1)
)
np.save(".build/dem.npy", a)
a.tofile(".build/dem.flt")
Path(".build/dem.hdr").write_text(
    f"ncols {a.shape[1]}\nnrows {a.shape[0]}\nxllcorner 0\nyllcorner 0\ncellsize 209\nbyteorder LSBFIRST\n"
)
subprocess.run(
    [
        "gdaldem",
        "hillshade",
        ".build/dem.flt",
        ".build/hill.tif",
        "-z",
        "2.4",
        "-alt",
        "45",
        "-compute_edges",
    ],
    check=True,
)
subprocess.run(
    [
        "gdal_translate",
        "-q",
        "-of",
        "JPEG",
        "-co",
        "QUALITY=91",
        ".build/hill.tif",
        "public/relief.jpg",
    ],
    check=True,
)


def coord(x, y):
    return [x / 512 * 360 - 180, degrees(atan(sinh(pi * (1 - y / 256))))]


Path("src/corners.json").write_text(
    json.dumps(
        [
            coord(x, y)
            for x, y in [
                (xs.start, ys.start),
                (xs.stop, ys.start),
                (xs.stop, ys.stop),
                (xs.start, ys.stop),
            ]
        ]
    )
)
