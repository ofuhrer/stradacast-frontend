#!/bin/sh
# Optional end-to-end test with an already-built StradaCast 2.3 checkout.
# Copy the model's tutorial inputs so no forecast or cache is written in its checkout.
set -eu
src=$(cd "${1:?Supply the path of a built StradaCast 2.3 checkout}" && pwd)
here=$(pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PYTHONDONTWRITEBYTECODE=1
cp "$src"/examples/synthetic.py "$src"/examples/point.toml "$src"/examples/offline.toml "$tmp"/
cd "$tmp"
"$src/.venv/bin/python" synthetic.py
"$src/.venv/bin/stradacast" prepare --config offline.toml
for profile in members probabilistic; do
    printf 'include = ["offline.toml"]\n[output]\nprofile = "%s"\nproducts = "%s"\npath = "data/%s"\n' "$profile" "$(if [ "$profile" = members ]; then echo members; else echo summaries; fi)" "$profile" > run.toml
    "$src/.venv/bin/stradacast" forecast --config run.toml --model ch1 --init-time 2026-01-01T00:00Z
    "$here/.venv/bin/python" "$here/tools/publish.py" "data/$profile" data/point feed --standalone "$profile.parquet"
done
"$here/.venv/bin/python" - <<'PY'
import geopandas as gp, json
import pyarrow.parquet as pq
from pathlib import Path
members,forecast=(gp.read_parquet(p+'.parquet') for p in ['members','probabilistic'])
for t in range(8):
    suffix=f'_{t}' if t else ''
    assert members['count'+suffix][0]==forecast['count'+suffix][0]==176
    assert members['state'+suffix][0]==forecast['state'+suffix][0]
    assert abs(members['iceProbability'+suffix][0]-forecast['iceProbability'+suffix][0])<1e-6
runs=json.loads(Path("feed/catalog.json").read_text())["runs"]
assert len(runs)==2
for profile in ["members","probabilistic"]:
    m=json.loads(pq.read_metadata(profile+".parquet").metadata[b"stradacast"])
    p=m["provenance"]
    assert p==next(r["provenance"] for r in runs if r["id"]==m["id"])
    assert (p["physicalCount"],p["weatherCount"])==(16,11)
    assert p["packageVersion"]=="2.3.0" and p["observationMode"]=="off"
    assert len(p["buildId"])==64 and p["engine"]=="column-3/balanced-2/adaptive-snow-2"
    assert str(Path.cwd()) not in json.dumps(m)
print('Member reduction and forecast summaries agree for all eight times.')
PY

# Exercise a real assisted forecast. Only its mode belongs in public provenance.
PYTHONPATH="$src" "$src/.venv/bin/python" - <<'PY'
from pathlib import Path
from examples.observations import prepare, ISSUE
from stradacast import Forecast
root = Path("assisted")
root.mkdir()
config = prepare(root, Path("data/synthetic"))
job = Forecast.from_config(
    config,
    output=dict(path=root.resolve() / "runs", variables=["surface_temperature", "state"]),
)
result = job.run("ch1", ISSUE)
assert result.verify()["observations"]["initialized"] > 0
Path("network-path").write_text(str(job.config.geography.network))
PY
"$here/.venv/bin/python" "$here/tools/publish.py" assisted/runs "$(cat network-path)" assisted-feed --standalone assisted.parquet
"$here/.venv/bin/python" - <<'PY'
import json
from pathlib import Path
import pyarrow.parquet as pq
run = json.loads(Path("assisted-feed/catalog.json").read_text())["runs"][0]
file = json.loads(pq.read_metadata("assisted.parquet").metadata[b"stradacast"])
assert run["provenance"] == file["provenance"]
assert run["provenance"]["observationMode"] == "both"
for private in ["sensor-0", "packet_sha256", "previous_sha256", str(Path.cwd())]:
    assert private not in json.dumps([run, file])
print("Assisted mode is visible without exporting sensor details.")
PY
