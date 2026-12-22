"""Write a multi-time GeoParquet example from the small GeoJSON example."""

import json
from pathlib import Path

import geopandas as gp
import pyarrow.parquet as pq

root = Path(__file__).resolve().parents[1] / "public"
geo = json.loads((root / "example.geojson").read_text())
data = gp.GeoDataFrame.from_features(geo, crs=4326)
for key in ["state", "temperature", "iceProbability"]:
    a = data.pop(key)
    for t in range(len(geo["properties"]["times"])):
        data[key + (f"_{t}" if t else "")] = a.str[t]
path = root / "example.parquet"
data.to_parquet(path, index=False)
table = pq.read_table(path)
pq.write_table(
    table.replace_schema_metadata(
        {**table.schema.metadata, b"stradacast": json.dumps(geo["properties"]).encode()}
    ),
    path,
    compression="zstd",
    row_group_size=1,
)
