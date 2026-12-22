#!/bin/sh
# Optional end-to-end test with an already-built StradaCast 2.0 development tree.
# Copy the model's tutorial inputs so no forecast or cache is written in its checkout.
set -eu
src=$(cd "${1:?Supply the path of a built StradaCast 2.0 checkout}" && pwd)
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
from pathlib import Path
members,forecast=(gp.read_parquet(p+'.parquet') for p in ['members','probabilistic'])
for t in range(8):
    suffix=f'_{t}' if t else ''
    assert members['count'+suffix][0]==forecast['count'+suffix][0]==176
    assert members['state'+suffix][0]==forecast['state'+suffix][0]
    assert abs(members['iceProbability'+suffix][0]-forecast['iceProbability'+suffix][0])<1e-6
assert len(json.loads(Path('feed/catalog.json').read_text())['runs'])==2
print('Member reduction and forecast summaries agree for all eight times.')
PY
