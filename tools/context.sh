#!/bin/sh
# Run after cartography.py, with GDAL's MVT and PMTiles writers available.
set -eu
ogr2ogr -overwrite -f GPKG .build/context.gpkg .build/Road.shp -nln context -select OBJVAL -where "OBJVAL NOT IN ('Fussweg','Fahrstraes')"
for layer in cantons lakes towns rivers; do
  ogr2ogr -update -overwrite .build/context.gpkg .build/$layer.geojson -nln "$layer"
done
ogr2ogr -overwrite -f PMTiles .build/context.pmtiles .build/context.gpkg -dsco MINZOOM=5 -dsco MAXZOOM=11 -dsco 'CONF={"context":{"minzoom":9,"maxzoom":11}}' -dsco NAME=SwissContext
mv .build/context.pmtiles public/
