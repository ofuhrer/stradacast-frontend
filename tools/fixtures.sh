#!/bin/sh
# Regenerate portable examples in a new directory using only synthetic inputs.
set -eu
src=$(cd "${1:?Supply the current built core checkout}" && pwd)
here=$(cd "$(dirname "$0")/.." && pwd)
mkdir "${2:?Supply a new output directory}"
out=$(cd "$2" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PYTHONDONTWRITEBYTECODE=1
cp "$src"/examples/synthetic.py "$src"/examples/point.toml "$src"/examples/offline.toml "$tmp"/
cd "$tmp"
py=$src/.venv/bin/python
publish=$here/tools/publish.py
"$py" synthetic.py
"$src/.venv/bin/stradacast" prepare --config offline.toml
"$src/.venv/bin/stradacast" forecast --config offline.toml --model ch1 --init-time 2026-01-01T00:00Z
"$py" "$publish" data/offline-runs data/point "$out/sample-feed" --standalone "$out/sample-feed/offline.parquet"
cd "$src"
"$py" -c 'import sys; from pathlib import Path; from examples.continuous import demo; demo(Path(sys.argv[1]))' "$tmp"
cd "$tmp"
"$py" "$publish" history-2 "network/$(cat network/CURRENT)" "$out/continuous" \
    --analysis --earlier history-0 --earlier history-1 --source "Synthetic analysis tutorial (KENDA stand-in)"
for manifest in runs/*/manifest.json; do
    "$py" "$publish" "$(dirname "$manifest")" network "$out/continuous"
done
