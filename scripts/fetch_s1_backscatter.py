"""Build the Sentinel-1 backscatter layer used by LandWatch to confirm vertical structures.

New buildings add double-bounce scattering, so VV backscatter rises by several dB between dates;
bare soil, grading and harvest do not (dev points: buildings DEV-01 +5.1 dB, DEV-02 +3.2 dB;
earthworks DEV-03 -0.5, DEV-04 -0.3; unchanged within +-1.2 dB, from the pack's own S1A RTC QA).

Source: Copernicus Sentinel-1 GRD on the Copernicus Data Space Ecosystem (EU), processed on the
openEO back-end to terrain-flattened gamma0 (RTC), temporal median per period, one orbit direction
for both years. Free account: https://dataspace.copernicus.eu (login opens in your browser).

Output: layers/s1_backscatter_2023_2025.tif, int16 dB x 100, same grid as the data pack:
  band 1 = VV 2023, band 2 = VV 2025, band 3 = VH 2023, band 4 = VH 2025  (-32768 = no data)

Install:  python3 -m pip install openeo rasterio numpy
Run:      python3 scripts/fetch_s1_backscatter.py --pack data/new-tashkent

Before writing, the script compares its VV change at the 8 development points with the pack's
reference values (column s1_vv_diff_db in 04_validation/dev_examples.gpkg) and stops if they disagree.
"""
from __future__ import annotations

import argparse
import os
import sqlite3
import struct
import sys
import tempfile

import numpy as np
import rasterio
from rasterio.warp import Resampling, reproject

BACKEND = "openeo.dataspace.copernicus.eu"
NODATA = -32768


def find_pack(path: str) -> str:
    for candidate in (path, os.path.join(path, "uzspace_ch2_new_tashkent_pack")):
        if os.path.isfile(os.path.join(candidate, "02_sentinel2", "s2_20250816_10m_6band.tif")):
            return candidate
    sys.exit(f"Data pack not found under {path}")


def gpkg_points(path: str, table: str) -> list[tuple[str, float, float, float | None]]:
    """Read point_id, x, y, s1_vv_diff_db from a GeoPackage without GDAL (standard GP header + WKB point)."""
    con = sqlite3.connect(path)
    try:
        cols = [r[1] for r in con.execute(f"PRAGMA table_info({table})")]
        geom = next(c for c in cols if c.lower() in ("geom", "geometry"))
        s1 = "s1_vv_diff_db" if "s1_vv_diff_db" in cols else "NULL"
        rows = con.execute(f"SELECT point_id, {geom}, {s1} FROM {table} ORDER BY fid").fetchall()
    finally:
        con.close()
    out = []
    for pid, blob, ref in rows:
        flags = blob[3]
        envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(flags >> 1) & 7]
        wkb = blob[8 + envelope:]
        endian = "<" if wkb[0] == 1 else ">"
        x, y = struct.unpack(endian + "dd", wkb[5:21])
        out.append((str(pid), x, y, None if ref is None else float(ref)))
    return out


def cube_for(con, extent: dict, start: str, end: str, orbit: str):
    cube = con.load_collection(
        "SENTINEL1_GRD", spatial_extent=extent, temporal_extent=[start, end], bands=["VV", "VH"],
        properties={"sat:orbit_state": lambda od: od == orbit},
    )
    cube = cube.sar_backscatter(coefficient="gamma0-terrain")  # back-end default DEM (Copernicus 30 m)
    return cube.reduce_dimension(dimension="t", reducer="median")


def to_grid(src_path: str, profile: dict) -> np.ndarray:
    """Reproject a downloaded linear-power GeoTIFF (bands VV, VH) onto the pack grid; return dB float32."""
    with rasterio.open(src_path) as src:
        out = np.full((2, profile["height"], profile["width"]), np.nan, dtype=np.float32)
        for band in (1, 2):
            reproject(rasterio.band(src, band), out[band - 1], src_transform=src.transform, src_crs=src.crs,
                      dst_transform=profile["transform"], dst_crs=profile["crs"], resampling=Resampling.bilinear,
                      src_nodata=src.nodata, dst_nodata=np.nan)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(out > 0, 10 * np.log10(out), np.nan).astype(np.float32)


def window_median(arr: np.ndarray, transform, x: float, y: float, half: int = 1) -> float:
    col, row = ~transform * (x, y)
    col, row = int(col), int(row)
    win = arr[max(0, row - half):row + half + 1, max(0, col - half):col + half + 1]
    return float(np.nanmedian(win)) if np.isfinite(win).any() else float("nan")


def self_check(vv23: np.ndarray, vv25: np.ndarray, transform, dev: list) -> bool:
    print("Self-check vs pack S1A RTC reference at the 8 development points (dB, 3x3 median):")
    print("  point     reference   this layer")
    agree, compared = 0, 0
    for pid, x, y, ref in dev:
        mine = window_median(vv25, transform, x, y) - window_median(vv23, transform, x, y)
        print(f"  {pid:8s} {('%+.2f' % ref) if ref is not None else '  n/a':>9s}   {mine:+8.2f}")
        if ref is not None and np.isfinite(mine):
            compared += 1
            # strong structure signal (>= +2 dB) must be reproduced; quiet points must stay below +2 dB
            if (ref >= 2) == (mine >= 2):
                agree += 1
    print(f"  agreement on 'rise >= +2 dB': {agree}/{compared}")
    return compared >= 6 and agree >= compared - 1


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pack", default="data/new-tashkent")
    parser.add_argument("--out", default="layers/s1_backscatter_2023_2025.tif")
    parser.add_argument("--orbit", default="ASCENDING", choices=["ASCENDING", "DESCENDING"])
    parser.add_argument("--window", default="07-15:09-15", help="MM-DD:MM-DD around the mid-August S2 dates")
    parser.add_argument("--keep", default="", help="folder to keep the raw openEO downloads")
    parser.add_argument("--force", action="store_true", help="write even if the self-check fails")
    args = parser.parse_args()

    import openeo

    pack = find_pack(args.pack)
    ref_tif = os.path.join(pack, "02_sentinel2", "s2_20250816_10m_6band.tif")
    with rasterio.open(ref_tif) as ref:
        profile = {"crs": ref.crs, "transform": ref.transform, "width": ref.width, "height": ref.height}
        b = ref.bounds
    pad = 200  # metres, so bilinear resampling has data at the edges
    extent = {"west": b.left - pad, "south": b.bottom - pad, "east": b.right + pad, "north": b.top + pad, "crs": 32642}
    dev = gpkg_points(os.path.join(pack, "04_validation", "dev_examples.gpkg"), "dev_examples")

    print(f"Connecting to {BACKEND} (a browser login link will be shown) ...", flush=True)
    con = openeo.connect(BACKEND).authenticate_oidc()
    m0, m1 = args.window.split(":")
    work = args.keep or tempfile.mkdtemp(prefix="landwatch_s1_")
    os.makedirs(work, exist_ok=True)
    layers = {}
    for year in (2023, 2025):
        start, end = f"{year}-{m0}", f"{year}-{m1}"
        print(f"Submitting {args.orbit} Sentinel-1 RTC median {start}..{end} (batch job, a few minutes) ...", flush=True)
        job = cube_for(con, extent, start, end, args.orbit).create_job(title=f"LandWatch S1 {year}", out_format="GTiff")
        job.start_and_wait()
        folder = os.path.join(work, str(year))
        paths = job.get_results().download_files(folder)
        tif = next(str(p) for p in paths if str(p).lower().endswith((".tif", ".tiff")))
        layers[year] = to_grid(tif, profile)
        print(f"  {year}: {np.isfinite(layers[year][0]).mean() * 100:.1f}% of grid covered, "
              f"median VV {np.nanmedian(layers[year][0]):.1f} dB", flush=True)

    ok = self_check(layers[2023][0], layers[2025][0], profile["transform"], dev)
    if not ok and not args.force:
        sys.exit("Self-check FAILED: VV change does not match the reference at the dev points. "
                 "Try --orbit DESCENDING. Nothing written.")
    stack = np.stack([layers[2023][0], layers[2025][0], layers[2023][1], layers[2025][1]])
    out = np.where(np.isfinite(stack), np.round(np.clip(stack, -50, 30) * 100), NODATA).astype(np.int16)
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    meta = {"driver": "GTiff", "dtype": "int16", "count": 4, "nodata": NODATA, "compress": "deflate", "predictor": 2,
            "tiled": True, "blockxsize": 256, "blockysize": 256, **profile}
    with rasterio.open(args.out, "w", **meta) as dst:
        dst.write(out)
        for i, name in enumerate(["VV 2023", "VV 2025", "VH 2023", "VH 2025"], 1):
            dst.set_band_description(i, name + " gamma0-terrain dB x100, temporal median")
        dst.update_tags(source="Copernicus Sentinel-1 GRD, CDSE openEO sar_backscatter gamma0-terrain (back-end default DEM)",
                        orbit=args.orbit, window=args.window, self_check="passed" if ok else "forced")
    print(f"Wrote {args.out}")


if __name__ == "__main__":
    main()
