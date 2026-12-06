"""Fetch the Copernicus GHSL built-up surface for 2018 onto the pack grid ("already built before period 1").

The brief suggests pre-2023 baselines such as GHS-BUILT-S as context: "already built before Period 1",
not as 2023-2025 change evidence. GHS-BUILT-S R2023A at 10 m (epoch 2018, from a Sentinel-2 composite)
gives the built-up surface in m2 per 10 m cell (0-100).

Source: the global 10 m GeoTIFF on the AWS Open Data bucket jrc-ghsl (World Mollweide, EPSG:54009).
Only the pilot window is read over HTTP range requests (a few MB). If that fails, the script downloads
the JRC tile R5_C24 (about 230 MB) once and reads it from the zip.

Output: layers/ghsl_built_s_2018.tif, uint8 on the pack grid (EPSG:32642, 10 m), built-up m2 per cell
(0-100), 255 = no data. A sanity check compares it with the pack's OSM buildings before writing.

Usage:  python3 scripts/fetch_ghsl_built.py --pack data/new-tashkent
Citation: Pesaresi, M., Politis, P. (2023): GHS-BUILT-S R2023A - GHS built-up surface grid, derived from
Sentinel-2 composite and Landsat, multitemporal (1975-2030). European Commission, Joint Research Centre.
"""
import argparse
import os
import sys
import urllib.request
import zipfile

import numpy as np
import rasterio
from rasterio.features import rasterize
from rasterio.warp import Resampling, reproject, transform_bounds
from rasterio.windows import from_bounds

COG = ("https://jrc-ghsl.s3.amazonaws.com/ghs-built-s/r2023a/54009/10m/2018/"
       "GHS_BUILT_S_E2018_GLOBE_R2023A_54009_10_V1_0.tif")
TILE = ("https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_BUILT_S_GLOBE_R2023A/"
        "GHS_BUILT_S_E2018_GLOBE_R2023A_54009_10/V1-0/tiles/GHS_BUILT_S_E2018_GLOBE_R2023A_54009_10_V1_0_R5_C24.zip")
OUT = "layers/ghsl_built_s_2018.tif"
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif,.zip")
os.environ.setdefault("GDAL_HTTP_MULTIRANGE", "YES")
os.environ.setdefault("GDAL_HTTP_MERGE_CONSECUTIVE_RANGES", "YES")


def find_pack(path):
    for c in (path, os.path.join(path, "uzspace_ch2_new_tashkent_pack")):
        if os.path.isfile(os.path.join(c, "02_sentinel2", "s2_20250816_10m_6band.tif")):
            return c
    sys.exit("data pack not found: give --pack data/new-tashkent")


def open_source(source):
    if source:
        return rasterio.open(source)
    try:
        src = rasterio.open("/vsicurl/" + COG)
        block = src.block_shapes[0]
        print(f"GHSL COG on AWS: {src.width} x {src.height} px, blocks {block}, CRS {src.crs}")
        if block[1] > 8192:
            print("The file is not tiled; falling back to the JRC tile.")
            src.close()
        else:
            return src
    except Exception as error:  # network, proxy or GDAL without curl
        print(f"Range reads from AWS failed ({error}); falling back to the JRC tile.")
    cache = os.path.join(os.path.expanduser("~"), ".cache", "landwatch")
    os.makedirs(cache, exist_ok=True)
    path = os.path.join(cache, os.path.basename(TILE))
    if not os.path.exists(path):
        print(f"Downloading {TILE} (about 230 MB) ...")
        def progress(blocks, size, total):
            if total > 0 and blocks % 400 == 0:
                print(f"  {min(100, blocks * size * 100 // total)}%", flush=True)
        try:
            urllib.request.urlretrieve(TILE, path + ".part", progress)
        except OSError as error:
            sys.exit(f"Download failed ({error}). Check the internet connection, or download the tile in a browser "
                     f"and pass the .tif inside it with --source.")
        os.replace(path + ".part", path)
    name = next(n for n in zipfile.ZipFile(path).namelist() if n.lower().endswith(".tif"))
    return rasterio.open(f"/vsizip/{path}/{name}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="data/new-tashkent")
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--source", help="local GHS-BUILT-S 10 m GeoTIFF (skips the download)")
    args = ap.parse_args()
    pack = find_pack(args.pack)
    with rasterio.open(os.path.join(pack, "02_sentinel2", "s2_20250816_10m_6band.tif")) as ref:
        crs, transform, width, height, bounds = ref.crs, ref.transform, ref.width, ref.height, ref.bounds
    with open_source(args.source) as src:
        left, bottom, right, top = transform_bounds(crs, src.crs, *bounds, densify_pts=21)
        margin = 200
        window = from_bounds(left - margin, bottom - margin, right + margin, top + margin, src.transform)
        window = window.round_offsets().round_lengths()
        print(f"Reading window {int(window.width)} x {int(window.height)} px ...")
        data = src.read(1, window=window, boundless=True, fill_value=src.nodata if src.nodata is not None else 0)
        nodata = src.nodata
        src_transform = src.window_transform(window)
        src_crs = src.crs
    data = data.astype(np.float32)
    if nodata is not None:
        data[data == nodata] = np.nan
    data[(data < 0) | (data > 100)] = np.nan   # built-up m2 per 10 m cell is 0-100
    out = np.full((height, width), np.nan, np.float32)
    reproject(data, out, src_transform=src_transform, src_crs=src_crs, dst_transform=transform, dst_crs=crs,
              resampling=Resampling.average, src_nodata=np.nan, dst_nodata=np.nan)
    built = np.where(np.isnan(out), 255, np.clip(np.round(out), 0, 100)).astype(np.uint8)
    valid = built != 255
    print(f"Pack pixels with data: {valid.mean():.1%}; with any built-up surface: {(built[valid] > 0).mean():.1%}")

    # Sanity check: OSM buildings (undated, but mostly older than 2018 here) should fall on GHSL built-up cells.
    import sqlite3, struct
    con = sqlite3.connect(os.path.join(pack, "03_context", "osm_buildings.gpkg"))
    table, column = con.execute("SELECT table_name, column_name FROM gpkg_geometry_columns").fetchone()
    shapes = []
    for (blob,) in con.execute(f'SELECT "{column}" FROM "{table}"'):
        env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
        try:
            from shapely import from_wkb
            shapes.append(from_wkb(bytes(blob[8 + env:])))
        except ImportError:
            sys.exit("pip install shapely (needed for the OSM sanity check)")
    con.close()
    osm = rasterize(((g, 1) for g in shapes if g is not None and not g.is_empty), out_shape=(height, width), transform=transform, dtype=np.uint8)
    agree = (built[(osm == 1) & valid] >= 25).mean()
    print(f"Sanity check: {agree:.1%} of OSM building pixels have at least 25 m2 of GHSL 2018 built-up surface")
    if agree < 0.3:
        sys.exit("GHSL does not line up with OSM buildings; not writing the layer (check the source and projection).")
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with rasterio.open(args.out, "w", driver="GTiff", width=width, height=height, count=1, dtype="uint8", crs=crs,
                       transform=transform, nodata=255, compress="deflate", predictor=2) as dst:
        dst.write(built, 1)
        dst.update_tags(source="GHS-BUILT-S R2023A, epoch 2018, 10 m (JRC)", units="built-up m2 per 10 m cell",
                        citation="Pesaresi, Politis (2023), European Commission JRC")
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
