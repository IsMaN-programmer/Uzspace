"""Build the 2025 re-greening layer used by LandWatch to separate seasonal harvest from construction.

For every pixel of the official 10 m New Tashkent grid it computes the MAXIMUM NDVI seen in clear
Sentinel-2 L2A observations between 1 April and 31 July 2025 (all before the 2025-08-16 comparison
scene), plus the number of clear observations. A field harvested in summer 2025 was green earlier
in the same season; a construction site cleared before spring 2025 was not.

Source: Copernicus Sentinel-2 L2A, tile 42TWL, via the Microsoft Planetary Computer STAC API
(the same source the official data pack was processed from). No account is needed.

Output: layers/s2_maxndvi_2025_aprjul.tif, int16, 2 bands, same grid as the data pack:
  band 1 = max NDVI x 10000 (-32768 = no clear observation)
  band 2 = number of clear observations

Install:  python3 -m pip install pystac-client planetary-computer rasterio numpy
Run:      python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent

Before computing anything, the script downloads the official 2025-08-16 scene again and checks that
its corrected B04/B08 values match the pack. This catches the Processing Baseline 04.00 radiometric
offset (+1000 DN on all 2025 scenes), which would otherwise bias every NDVI value.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import os
import sys
import time

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"
COLLECTION = "sentinel-2-l2a"
TILE = "42TWL"
CHECK_ITEM = "S2B_MSIL2A_20250816T061629_R034_T42TWL_20250816T083133"  # the pack's period-2 scene
CLEAR_SCL = (4, 5, 7)  # vegetation, not-vegetated, unclassified (same rule as the main pipeline)
NODATA = -32768


def find_pack(path: str) -> str:
    for candidate in (path, os.path.join(path, "uzspace_ch2_new_tashkent_pack")):
        if os.path.isfile(os.path.join(candidate, "02_sentinel2", "s2_20250816_10m_6band.tif")):
            return candidate
    sys.exit(f"Data pack not found under {path} (expected 02_sentinel2/s2_20250816_10m_6band.tif)")


def offset_for(item) -> int:
    """L2A scenes with Processing Baseline >= 04.00 carry BOA_ADD_OFFSET = -1000 (DN shifted by +1000)."""
    baseline = str(item.properties.get("s2:processing_baseline", "99.99"))
    try:
        return 1000 if float(baseline) >= 4.0 else 0
    except ValueError:
        return 1000


def read_on_grid(href: str, profile: dict, resampling: Resampling, retries: int = 3) -> np.ndarray:
    """Read one asset window, resampled onto the pack grid (same CRS: nearest = exact pixel match)."""
    for attempt in range(retries):
        try:
            with rasterio.open(href) as src, WarpedVRT(
                src, crs=profile["crs"], transform=profile["transform"],
                width=profile["width"], height=profile["height"], resampling=resampling,
            ) as vrt:
                return vrt.read(1)
        except Exception as error:  # network hiccups on signed URLs
            if attempt == retries - 1:
                raise
            print(f"    retry after error: {error}", flush=True)
            time.sleep(3 * (attempt + 1))
    raise RuntimeError("unreachable")


def scene_ndvi(item, profile: dict) -> tuple[np.ndarray, np.ndarray]:
    """Return (ndvi float32 with NaN where not clear, clear mask) for one scene on the pack grid."""
    off = offset_for(item)
    red = read_on_grid(item.assets["B04"].href, profile, Resampling.nearest).astype(np.float32)
    nir = read_on_grid(item.assets["B08"].href, profile, Resampling.nearest).astype(np.float32)
    scl = read_on_grid(item.assets["SCL"].href, profile, Resampling.nearest)
    clear = np.isin(scl, CLEAR_SCL) & (red > 0) & (nir > 0)
    red = np.clip(red - off, 0, None)
    nir = np.clip(nir - off, 0, None)
    total = red + nir
    with np.errstate(divide="ignore", invalid="ignore"):
        ndvi = np.where(clear & (total > 0), (nir - red) / total, np.nan).astype(np.float32)
    return ndvi, clear


def self_check(catalog, profile: dict, pack_tif: str) -> None:
    """Re-download the pack's own 2025-08-16 scene and compare corrected B04/B08 against the pack."""
    items = list(catalog.search(collections=[COLLECTION], ids=[CHECK_ITEM]).items())
    if not items:
        sys.exit(f"Self-check failed: {CHECK_ITEM} not found on Planetary Computer.")
    item = items[0]
    off = offset_for(item)
    with rasterio.open(pack_tif) as pack:
        pack_red, pack_nir = pack.read(3).astype(np.int32), pack.read(4).astype(np.int32)
    red = read_on_grid(item.assets["B04"].href, profile, Resampling.nearest).astype(np.int32) - off
    nir = read_on_grid(item.assets["B08"].href, profile, Resampling.nearest).astype(np.int32) - off
    valid = (pack_red != 65535) & (pack_red > 0) & (red > 0)
    d_red = float(np.median(np.abs(red[valid] - pack_red[valid])))
    d_nir = float(np.median(np.abs(nir[valid] - pack_nir[valid])))
    print(f"Self-check vs pack 2025-08-16 (offset {off}): median |dB04| = {d_red:.1f} DN, |dB08| = {d_nir:.1f} DN")
    if d_red > 20 or d_nir > 20:
        sys.exit("Self-check FAILED: downloaded values do not match the pack (offset or grid problem). Nothing written.")
    print("Self-check passed: scaling and grid alignment match the official pack.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pack", default="data/new-tashkent", help="unpacked data pack folder")
    parser.add_argument("--out", default="layers/s2_maxndvi_2025_aprjul.tif")
    parser.add_argument("--start", default="2025-04-01")
    parser.add_argument("--end", default="2025-07-31")
    parser.add_argument("--max-cloud", type=float, default=60.0, help="scene-level eo:cloud_cover limit (SCL masks the rest)")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()

    import planetary_computer
    import pystac_client

    pack = find_pack(args.pack)
    pack_tif = os.path.join(pack, "02_sentinel2", "s2_20250816_10m_6band.tif")
    with rasterio.open(pack_tif) as ref:
        profile = {"crs": ref.crs, "transform": ref.transform, "width": ref.width, "height": ref.height}
        bbox = transform_bounds(ref.crs, "EPSG:4326", *ref.bounds)

    catalog = pystac_client.Client.open(STAC_URL, modifier=planetary_computer.sign_inplace)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MULTIRANGE="YES",
                      GDAL_HTTP_MERGE_CONSECUTIVE_RANGES="YES", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2"):
        build(catalog, profile, pack_tif, bbox, args)


def build(catalog, profile: dict, pack_tif: str, bbox, args) -> None:
    self_check(catalog, profile, pack_tif)

    search = catalog.search(
        collections=[COLLECTION], bbox=bbox, datetime=f"{args.start}/{args.end}",
        query={"eo:cloud_cover": {"lt": args.max_cloud}, "s2:mgrs_tile": {"eq": TILE}},
    )
    items = sorted(search.items(), key=lambda it: it.datetime)
    if not items:
        sys.exit("No Sentinel-2 scenes found for the requested window.")
    print(f"Found {len(items)} scenes for tile {TILE} between {args.start} and {args.end}:")

    best = np.full((profile["height"], profile["width"]), -np.inf, dtype=np.float32)
    count = np.zeros((profile["height"], profile["width"]), dtype=np.int16)
    with cf.ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(scene_ndvi, it, profile): it for it in items}
        for future in cf.as_completed(futures):
            item = futures.pop(future)  # drop the reference so finished scenes are freed
            try:
                ndvi, clear = future.result()
            except Exception as error:
                print(f"  skip {item.id}: {error}", flush=True)
                continue
            np.fmax(best, np.nan_to_num(ndvi, nan=-np.inf), out=best)
            count += clear.astype(np.int16)
            print(f"  {item.datetime:%Y-%m-%d} {item.id[:3]} cloud {item.properties.get('eo:cloud_cover', 0):5.1f}%  "
                  f"clear {clear.mean() * 100:5.1f}%", flush=True)

    out = np.where(np.isfinite(best), np.round(np.clip(best, -1, 1) * 10000), NODATA).astype(np.int16)
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    meta = {"driver": "GTiff", "dtype": "int16", "count": 2, "nodata": NODATA, "compress": "deflate",
            "predictor": 2, "tiled": True, "blockxsize": 256, "blockysize": 256, **profile}
    with rasterio.open(args.out, "w", **meta) as dst:
        dst.write(out, 1)
        dst.write(count, 2)
        dst.set_band_description(1, f"max NDVI x10000, clear S2 L2A {args.start}..{args.end}")
        dst.set_band_description(2, "number of clear observations")
        dst.update_tags(source=f"Copernicus Sentinel-2 L2A tile {TILE} via Microsoft Planetary Computer",
                        scenes=str(len(items)), window=f"{args.start}/{args.end}", clear_scl=str(CLEAR_SCL))
    valid = out != NODATA
    print(f"Wrote {args.out}: {valid.mean() * 100:.1f}% of pixels observed, "
          f"median clear observations {int(np.median(count[valid])) if valid.any() else 0}, "
          f"share with max NDVI >= 0.5: {(out[valid] >= 5000).mean() * 100:.1f}%")


if __name__ == "__main__":
    main()
