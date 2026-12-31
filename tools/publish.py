"""Publish a pinned StradaCast 2.3 result as static, compressed Arrow IPC files."""

import argparse
import contextlib
import fcntl
import gzip
import hashlib
import json
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import geopandas as gp
import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
import shapely as sh
import zarr
from pyproj import Transformer

from products import ANALYSIS, MAP, forecast_products, history_products

ROOT = Path(__file__).resolve().parents[1]
ZONES = "ZH BE LU UR SZ OW NW GL ZG FR SO BS BL SH AR AI SG GR AG TG TI VD VS NE GE JU LI".split()


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def checked(file, expected):
    if digest(file) != expected:
        raise ValueError("Integrity check failed for " + file.name)


def pin(root, networks):
    if (root / "CURRENT").exists():
        version = (root / "CURRENT").read_text().strip()
        if not version.isalnum():
            raise ValueError("Invalid CURRENT")
        root = root / version
    m = json.loads((root / "manifest.json").read_text())
    if (
        m.get("complete") is not True
        or m["versions"]["schema"] != 2
        or m["versions"]["classification"] != 1
    ):
        raise ValueError(
            "Expected a completed StradaCast schema 2, classification 1 forecast"
        )
    version = m["network_version"]
    if not version.isalnum():
        raise ValueError("Invalid network version")
    folder = networks if (networks / "network.json").exists() else networks / version
    network = json.loads((folder / "network.json").read_text())
    if network["version"] != version or m["samples"] != network["points"]:
        raise ValueError("Network identity or sample count mismatch")
    for f in ["roads.parquet", "samples.parquet"]:
        checked(folder / f, network["checksums"][f])
    listing = root / "SHA256SUMS"
    checked(listing, m["checksums_digest"])
    with listing.open() as stream:
        for line in stream:
            h, key = line.strip().split("  ", 1)
            if ".." in Path(key).parts or Path(key).is_absolute():
                raise ValueError("Invalid checksum path")
            checked(root / key, h)
    return root, m, folder, network


def geometry(folder, crosswalk, boundaries):
    s = gp.read_parquet(
        folder / "samples.parquet",
        columns=[
            "sample_id",
            "road_id",
            "lon",
            "lat",
            "distance_m",
            "length_m",
            "category",
            "geometry",
            "supported",
            "elevation",
        ],
    )
    n = len(s)
    if s.crs.to_epsg() != 2056:
        raise ValueError("Expected LV95 sample positions")
    x, y = s.lon.to_numpy().copy(), s.lat.to_numpy().copy()
    ex, ey = x.copy(), y.copy()
    if s.road_id.notna().any():
        r = gp.read_parquet(
            folder / "roads.parquet", columns=["road_id", "geometry", "offset_m"]
        )
        # A canton boundary may split one UUID into several non-contiguous parts.
        # distance_m is on the original line. Locate the matching clipped interval.
        intervals = r[["road_id", "offset_m"]].copy()
        intervals["part"] = np.arange(len(r))
        indices = pd.merge_asof(
            s[["road_id", "distance_m"]]
            .dropna()
            .reset_index()
            .sort_values("distance_m"),
            intervals.sort_values("offset_m"),
            by="road_id",
            left_on="distance_m",
            right_on="offset_m",
        )
        if indices.part.isna().any():
            raise ValueError("Sample without matching road part")
        indices = indices.set_index("index").sort_index()
        project = Transformer.from_crs(2056, 4326, always_xy=True)
        for block in range(0, len(indices), 100000):
            rows = indices.iloc[block : block + 100000]
            ids = rows.index.to_numpy()
            geom = r.geometry.to_numpy()[rows.part.to_numpy(dtype=int)]
            d = (rows.distance_m - rows.offset_m).to_numpy()
            half = s.length_m.to_numpy()[ids] * 0.5
            extent = sh.length(geom)
            if np.any((d - half < -0.01) | (d + half > extent + 0.01)):
                raise ValueError("Sample falls outside its clipped road")
            positions = s.geometry.to_numpy()[ids]
            reverse = sh.distance(sh.line_interpolate_point(geom, d), positions) > 0.05
            d = np.where(reverse, extent - d, d)
            if np.any(
                sh.distance(sh.line_interpolate_point(geom, d), positions) > 0.05
            ):
                raise ValueError("Road interpolation disagrees with sample geometry")
            for a, c, offset in [(x, y, -half), (ex, ey, half)]:
                p = sh.line_interpolate_point(geom, np.maximum(0, d + offset))
                a[ids], c[ids] = project.transform(sh.get_x(p), sh.get_y(p))
    if boundaries:
        regions = gp.read_file(boundaries, layer="tlm_kantonsgebiet").to_crs(2056)
        regions["code"] = [ZONES[int(i) - 1] for i in regions.kantonsnummer]
    else:
        regions = gp.read_file(ROOT / "tools/cantons.geojson").to_crs(2056)
    zone = np.full(n, len(ZONES), "u1")
    idx = sh.STRtree(s.geometry).query(regions.geometry, predicate="intersects")
    zone[idx[1]] = np.array([ZONES.index(code) for code in regions.code])[idx[0]]
    road = s.road_id.fillna(s.sample_id)
    name = s.category.astype(str) + " · " + s.sample_id.str.slice(0, 12)
    if crosswalk:
        lookup = pd.read_csv(crosswalk, dtype=str).set_index(
            "road_id", verify_integrity=True
        )
        name = road.map(lookup["name"]).fillna(name)
        road = road.map(lookup["road"]).fillna(road)
    f = lambda a: np.asarray(a, dtype="<f4")
    table = pa.table(
        dict(
            x=f(x),
            y=f(y),
            endX=f(ex),
            endY=f(ey),
            length=f(s.length_m),
            alt=f(s.elevation),
            zone=zone,
            flags=(~s.supported.to_numpy(bool)).astype("u1"),
            road=pa.array(road).dictionary_encode(),
            name=pa.array(name).dictionary_encode(),
        )
    )
    return table


def write_table(file, table):
    with tempfile.NamedTemporaryFile(dir=file.parent, delete=False) as tmp:
        path = Path(tmp.name)
        with gzip.GzipFile(
            fileobj=tmp, mode="wb", compresslevel=2, mtime=0, filename=""
        ) as compressed:
            with pa.ipc.new_stream(compressed, table.schema) as out:
                out.write_table(table)
    os.replace(path, file)


def reduce_ensemble(s, temperatures):
    """Reduce the complete set of physical × weather trajectories."""
    if (s > 9).any():
        raise ValueError("Unexpected state code")
    count = (s > 0).sum(axis=1)
    best = np.zeros_like(count)
    mode = np.zeros_like(count)
    for code in range(1, 10):
        hits = (s == code).sum(axis=1)
        mode[(hits >= best) & (hits > 0)] = code
        best = np.maximum(best, hits)
    ice = (s >= 8).sum(axis=1) / np.maximum(count, 1)
    finite = np.isfinite(temperatures)
    denom = finite.sum(axis=1)
    avg = np.where(finite, temperatures, 0).sum(axis=1, dtype=np.float64) / np.maximum(
        denom, 1
    )
    return mode, np.where(denom > 0, avg, np.nan), ice, count


def analysis_input(args):
    """Pin and check a sequence of deterministic Balanced history checkpoints."""
    from stradacast import AnalysisState
    from stradacast.products import classify

    folder = args.network
    network = json.loads((folder / "network.json").read_text())
    for name in ("samples.parquet", "roads.parquet"):
        checked(folder / name, network["checksums"][name])
    points = gp.read_parquet(folder / "samples.parquet")
    paths = [*args.earlier, args.run]
    meta = [json.loads((path / "analysis.json").read_text()) for path in paths]
    if len({m["design"] for m in meta}) != 1:
        raise ValueError("Cannot mix analysis designs")
    times = [datetime.fromisoformat(m["valid"]) for m in meta]
    if any((b - a).total_seconds() != 3600 for a, b in zip(times, times[1:])):
        raise ValueError("Supply consecutive hourly checkpoints, oldest first")
    if args.scenario != "representative":
        raise ValueError("Analysis requires Balanced representative history")
    epoch = datetime.fromisoformat(meta[0]["epoch"])
    mask = ~points.supported.to_numpy(bool)
    flags = mask.astype("u1") + 4 * (
        points.terrain_incomplete | points.local_incomplete
    ).to_numpy("u1")
    identity = hashlib.sha256(
        "".join(digest(p / "analysis.json") for p in paths).encode()
    ).hexdigest()
    m = dict(
        id=identity,
        checksums_digest=identity,
        init_time=meta[-1]["valid"],
        network_version=network["version"],
        samples=len(points),
        source=args.source,
        analysis_design=meta[0]["design"],
        epoch=meta[0]["epoch"],
        road_trajectories=len(meta[-1]["physical"]),
    )

    def populate(buf):
        for name in ("temp", "prob", *ANALYSIS):
            buf[name][:] = np.nan
        for k, (path, valid) in enumerate(zip(paths, times, strict=True)):
            saved = AnalysisState(path)
            for driver, state in saved.blocks(
                points, valid, block_points=args.block, epoch=epoch
            ):
                start = driver.first_row
                a = slice(start, start + len(state))
                # One forcing member and 16 physical draws. Use the package classifier
                # on the original float64 stores before any display precision reduction.
                road = (
                    state.to_dataset(dim="field")
                    .rename(physical="member")
                    .expand_dims(time=[0], axis=-1)
                )
                result = classify(road, ~mask[a], frozenset(["state", "conditions"]))
                for name, value in history_products(
                    road, result.conditions.values
                ).items():
                    buf[name][k, a] = value[:, 0]
                values = reduce_ensemble(
                    result.state.values, road.surface_temperature.values
                )
                for field, arr in zip(
                    ("state", "temp", "prob", "count"), values, strict=True
                ):
                    buf[field][k, a] = arr[:, 0]

    return folder, network, m, [v.timestamp() for v in times], mask, flags, populate


def arrays(root, m, scenario):
    summary = scenario + "/summaries"
    members = scenario + "/members"
    fields = m["groups"].get(summary, {})
    key = next(
        (
            v
            for v in (
                "surface_temperature_median",
                "surface_temperature_q0_5",
                "surface_temperature_mean",
            )
            if v in fields
        ),
        None,
    )
    if "state_probability" in fields and key:
        group = zarr.open_group(root / summary, mode="r")
        if not np.array_equal(group["class_id"][:], np.arange(1, 10)):
            raise ValueError("Unexpected class axis")
        mode, probs, count, temp = [
            group[k]
            for k in ("most_likely_state", "state_probability", "state_count", key)
        ]

        def read(a):
            return mode[a], temp[a], np.sum(probs[a, :, 7:9], axis=2), count[a]

        statistic = "Mean" if key.endswith("mean") else "Median"
    else:
        fields = m["groups"].get(members, {})
        if not {"surface_temperature", "state"} <= set(fields):
            raise ValueError(
                "Use a road or probabilistic export with surface temperature and state."
            )
        group = zarr.open_group(root / members, mode="r")
        state, temp = group["state"], group["surface_temperature"]
        if np.prod(state.shape[1:-1]) != m["road_trajectories"]:
            raise ValueError(
                "Member export is incomplete. Publish summaries or all trajectories."
            )

        def read(a):
            s = state[a].reshape(a.stop - a.start, -1, state.shape[-1])
            return reduce_ensemble(s, temp[a].reshape(s.shape))

        statistic = "Mean"
    if not np.array_equal(group["sample"][:], np.arange(m["samples"])):
        raise ValueError("Unexpected sample axis")
    return group["time"][:], read, statistic


def standalone(file, geometry_file, meta, buf, flags):
    """Write spatial row groups. Each step is independently projectable by name."""
    with gzip.open(geometry_file, "rb") as stream:
        network = pa.ipc.open_stream(stream).read_all()
    metadata = {
        "geo": json.dumps(
            dict(
                version="1.1.0",
                primary_column="geometry",
                columns={
                    "geometry": dict(
                        encoding="WKB", geometry_types=["Point", "LineString"]
                    )
                },
            )
        ),
        "stradacast": json.dumps(meta),
    }
    with tempfile.TemporaryDirectory(dir=file.parent) as folder:
        path = Path(folder) / "samples.parquet"
        with contextlib.ExitStack() as stack:
            writer = None
            for a in range(0, len(network), 32768):
                b = network.slice(a, 32768)
                xy = np.column_stack(
                    [b[k].to_numpy() for k in ["x", "y", "endX", "endY"]]
                ).reshape(-1, 2, 2)
                geom = sh.linestrings(xy)
                pts = b["length"].to_numpy() == 0
                geom[pts] = sh.points(xy[pts, 0])
                cols = dict(
                    geometry=pa.array(sh.to_wkb(geom)),
                    road=b["road"],
                    name=b["name"],
                    length_m=b["length"],
                    elevation=b["alt"],
                    flags=flags[a : a + len(b)],
                    canton=pa.array(np.array([*ZONES, "–"])[b["zone"].to_numpy()]),
                )
                for i, frame in enumerate(buf):
                    for key, out in [
                        ("state", "state"),
                        ("temp", "temperature"),
                        ("prob", "iceProbability"),
                        ("count", "count"),
                        *((key, key) for key in meta["products"]),
                    ]:
                        cols[out + (f"_{i}" if i else "")] = pa.array(
                            frame[key][a : a + len(b)], from_pandas=True
                        )
                data = pa.table(cols).replace_schema_metadata(metadata)
                if writer is None:
                    writer = stack.enter_context(
                        pq.ParquetWriter(path, data.schema, compression="zstd")
                    )
                writer.write_table(data)
        os.replace(path, file)


def catalogue(dest, entry):
    # Serialize only the catalogue swap. Readers always see the last complete publication.
    with (dest / ".publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        file = dest / "catalog.json"
        runs = json.loads(file.read_text())["runs"] if file.exists() else []
        runs = [entry] + [r for r in runs if r["id"] != entry["id"]]
        runs.sort(key=lambda r: datetime.fromisoformat(r["cycle"]), reverse=True)
        tmp = dest / ".catalog.tmp"
        tmp.write_text(json.dumps({"runs": runs}, indent=2) + "\n")
        os.replace(tmp, file)


def provenance(m, analysis):
    """Copy a path-free allowlist. Never expose native manifests or settings."""
    if analysis:
        return dict(
            schema=1,
            engine=m["analysis_design"],
            epoch=m["epoch"],
            physicalCount=m["road_trajectories"],
            weatherCount=1,
            initialization="analysis",
            nativeId=m["id"],
        )
    p = m["provenance"]
    contract = m["restart_contract"]
    physical = len(m["physical_draws"]) or 1
    weather = len(m["expected_members"])
    sampling = contract["physics"].get("sampling")
    layout = {}
    if sampling == "rotating-4-v1":
        # The standalone exporter can validate the layout without a model install.
        pairs = [(0, 3), (5, 6), (3, 1), (6, 4), (1, 2), (4, 7), (2, 0), (7, 5)]
        groups = [[] for _ in range(16)]
        for member in range(21):
            for draw in pairs[member % 8]:
                groups[draw].append(member)
                groups[15 - draw].append(member)
        if (
            m["model"] != "ch2"
            or m["expected_members"] != list(range(21))
            or physical != 16
            or p.get("weather_by_draw") != groups
            or p.get("draws_per_member") != 4
            or p.get("weighting") != "equal"
        ):
            raise ValueError("Inconsistent rotating CH2 forecast")
        layout = dict(sampling=sampling, drawsPerMember=4, weatherByDraw=groups)
    elif sampling is not None:
        raise ValueError("Unsupported sampling scheme")
    if (
        (4 if layout else physical) * weather != m["road_trajectories"]
        or p.get("schema") != (2 if layout else 1)
        or p.get("sampling") != sampling
        or p.get("weather_count") != weather
        or p.get("physical_count") != physical
        or p.get("engine") != contract["engine"]
        or not isinstance(p.get("build_id"), str)
        or len(p["build_id"]) != 64
    ):
        raise ValueError("Inconsistent forecast provenance")
    mode = m["observations"]["mode"] if "observations" in m else "off"
    if mode not in ("off", "measured", "nearby", "both"):
        raise ValueError("Unsupported observation mode")
    return dict(
        schema=p["schema"],
        **layout,
        engine=contract["engine"],
        nativeId=m["id"],
        packageVersion=m["package_version"],
        buildId=p["build_id"],
        observationMode=mode,
        physicalCount=physical,
        weatherCount=weather,
        epoch=contract["physics"].get("epoch"),
        initialization=m["initialization"]["method"],
        inputKind=p["input_kind"],
        forcingVersion=m["forcing_version"],
        classification=m["versions"]["classification"],
        weatherMembers=m["expected_members"],
        physicalDraws=m["physical_draws"],
        weighting=m["raw_ensemble_policy"],
        intervalMinutes=m["time_axis"]["interval_minutes"],
    )


def publish(args):
    if args.analysis:
        folder, network, m, t, mask, flags, populate = analysis_input(args)
        stat = "Mean"
        products = ANALYSIS
    else:
        root, m, folder, network = pin(args.run, args.network)
        t, read, stat = arrays(root, m, args.scenario)
        extra = forecast_products(root, m, args.scenario)
        products = tuple(extra)
        q = zarr.open_group(root / "quality", mode="r")
        mask = q["supported"][:] == 0
        flags = (
            mask.astype("u1")
            + 2 * q["mapping_uncertain"][:]
            + 4 * (q["terrain_incomplete"][:] | q["local_incomplete"][:])
        )
        if not np.array_equal(
            mask,
            ~pd.read_parquet(
                folder / "samples.parquet", columns=["supported"]
            ).supported.to_numpy(bool),
        ):
            raise ValueError("Quality mask differs from network")

        def populate(buf):
            for start in range(0, m["samples"], args.block):
                a = slice(start, min(m["samples"], start + args.block))
                state, temp, prob, count = read(a)
                if m["provenance"]["schema"] == 2 and not np.all(
                    count == np.where(mask[a, None], 0, m["road_trajectories"])
                ):
                    raise ValueError("Rotating forecast count differs from network support")
                for name, field in extra.items():
                    buf[name][:, a] = np.where(mask[a, None], np.nan, field[a]).T
                invalid = (count == 0) | mask[a, None]
                buf["state"][:, a] = np.where(invalid, 0, state).T
                buf["temp"][:, a] = np.where(mask[a, None], np.nan, temp).T
                buf["prob"][:, a] = np.where(invalid, np.nan, prob).T
                buf["count"][:, a] = np.where(invalid, 0, count).T

    dest = args.output
    dest.mkdir(exist_ok=True, parents=True)
    geo_hash = hashlib.sha256(
        (
            "v2" + network["version"] + (digest(args.labels) if args.labels else "")
        ).encode()
    )
    geo_hash.update(digest(args.boundaries or ROOT / "tools/cantons.geojson").encode())
    geometry_file = dest / (geo_hash.hexdigest() + ".arrow.bin")
    if not geometry_file.exists():
        write_table(geometry_file, geometry(folder, args.labels, args.boundaries))
    model = (
        "KENDA-CH1"
        if args.analysis
        else {"ch1": "ICON-CH1-EPS", "ch2": "ICON-CH2-EPS"}[m["model"]]
    )
    if m.get("provenance", {}).get("input_kind") == "labelled":
        model = f"Hourly weather · {m['model'].upper()} layout"
    uid = hashlib.sha256(
        (
            "viewer-products-1"
            + m["id"]
            + m["checksums_digest"]
            + geo_hash.hexdigest()
            + model
            + args.scenario
        ).encode()
    ).hexdigest()[:32]
    n = m["samples"]
    valid = [datetime.fromtimestamp(int(v), tz=timezone.utc).isoformat() for v in t]
    strip_size = 1024
    entry = dict(
        id=uid,
        networkVersion=m["network_version"],
        model=model,
        analysis=args.analysis,
        source=" · ".join(
            filter(
                None,
                [m["source"], network["attribution"], ", ".join(network["sources"])],
            )
        ),
        cycle=m["init_time"],
        statistic=stat + " surface temperature · " + args.scenario,
        trajectoryCount=m["road_trajectories"],
        provenance=provenance(m, args.analysis),
        times=valid,
        productSchema=1,
        cantons=network.get("selection", {}).get("cantons") or [],
        products=list(products),
        intervalMinutes=60 if args.analysis else m["time_axis"]["interval_minutes"],
    )
    if (
        not args.analysis
        and m.get("expected_members") == [0]
        and m.get("provenance", {}).get("input_kind") != "labelled"
    ):
        entry["mode"] = "light"
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        # Scatter bounded spatial reads into time-major files without materializing a national ensemble.
        dtype = np.dtype(
            [("state", "u1"), ("temp", "<f4"), ("prob", "<f4"), ("count", "<u2")]
            + [(name, "<f4") for name in products]
        )
        buf = np.memmap(Path(tmp) / "frames", dtype=dtype, mode="w+", shape=(len(t), n))
        populate(buf)

        def write_frame(k):
            time = valid[k]
            data = pa.table(
                {
                    key: buf[key][k]
                    for key in dtype.names
                    if key not in products or key in MAP
                }
                | {"flags": flags}
            )
            frame = dest / f"{uid}-{k}.arrow.bin"
            write_table(
                frame,
                data.replace_schema_metadata(
                    {"valid": time, "network": geometry_file.name, "run": uid}
                ),
            )
            return frame.name

        def write_strip(a):
            strip = dest / f"{uid}-s{a // strip_size}.arrow.bin"
            block = buf[:, a : a + strip_size].T
            data = pa.table(
                {
                    key: block[key].reshape(-1)
                    for key in ["temp", "prob", "state", "count", *products]
                }
            )
            write_table(strip, data.replace_schema_metadata({"run": uid}))
            return strip.name

        # Each worker owns a distinct file and a bounded slice of the read-only
        # time buffer. map preserves lead and road order even on slow storage.
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            frames = list(pool.map(write_frame, range(len(valid))))
            strips = list(pool.map(write_strip, range(0, n, strip_size)))
        if args.standalone:
            standalone(args.standalone, geometry_file, entry, buf, flags)
        buf = None  # Release the shared mapping before removing the directory.
    entry.update(
        network=geometry_file.name, strips=strips, blockSize=strip_size, frames=frames
    )
    catalogue(dest, entry)
    return uid


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("run", "network", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument(
        "--standalone",
        type=Path,
        help="Additionally export a self-contained GeoParquet file",
    )
    parser.add_argument("--scenario", default="representative")
    parser.add_argument(
        "--analysis",
        action="store_true",
        help="Only for KENDA-driven road analysis outputs",
    )
    parser.add_argument(
        "--source", help="Attribution and origin of the analysis forcing"
    )
    parser.add_argument(
        "--earlier",
        action="append",
        type=Path,
        default=[],
        help="Preceding analysis checkpoint. Repeat oldest first.",
    )
    parser.add_argument("--labels", type=Path, help="CSV of road_id,road,name")
    parser.add_argument(
        "--boundaries", type=Path, help="Full swissBOUNDARIES3D GeoPackage"
    )
    parser.add_argument("--block", type=int, default=2048)
    parser.add_argument("--workers", type=int, default=1, help="Concurrent Arrow file writers")
    args = parser.parse_args()
    if args.analysis and not args.source:
        parser.error("Supply --source for analysis forcing provenance")
    if args.earlier and not args.analysis:
        parser.error("--earlier requires --analysis")
    if args.block <= 0 or args.workers <= 0:
        parser.error("block and workers must be positive")
    print(publish(args))
