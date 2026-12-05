"""Build the Sentinel-1 VV/VH change layer used by LandWatch to confirm vertical structures.

New buildings add double-bounce scattering, so VV backscatter rises by several dB between dates,
while harvested or ploughed fields do not. The change is computed PER TRACK (same relative orbit,
same viewing geometry in both years) and then averaged over tracks, because mixing tracks with
different incidence angles in one composite blurs the change.

Source: Copernicus Sentinel-1 GRD (IW, VV+VH) on the Copernicus Data Space Ecosystem (EU), processed
on its openEO back-end to calibrated sigma0 (ellipsoid geocoding, the coefficient the back-end offers),
temporal median 15 Jul - 15 Sep of 2023 and of 2025. Free account: https://dataspace.copernicus.eu
(the login opens in your browser).

Output: layers/s1_change_2023_2025.tif, int16, same grid as the data pack:
  band 1 = mean VV change 2025 - 2023 over tracks, dB x 100
  band 2 = mean VH change, dB x 100
  band 3 = number of tracks used                       (-32768 = no data)

Install:  python3 -m pip install openeo rasterio numpy
Run:      python3 scripts/fetch_s1_backscatter.py --pack data/new-tashkent

The script prints the change at the 8 development points next to the pack's reference
(s1_vv_diff_db) and checks that the ascending and descending results agree with each other.
"""
from __future__ import annotations

import argparse
import os
import sqlite3
import struct
import sys

import numpy as np
import rasterio
from rasterio.warp import Resampling, reproject

BACKEND = "openeo.dataspace.copernicus.eu"
NODATA = -32768
# Sentinel-1A relative orbits covering the pilot in both 2023 and 2025 (from the CDSE scene lists).
DEFAULT_TRACKS = "ASCENDING:71,ASCENDING:173,DESCENDING:78,DESCENDING:151"


def find_pack(path: str) -> str:
    for candidate in (path, os.path.join(path, "uzspace_ch2_new_tashkent_pack")):
        if os.path.isfile(os.path.join(candidate, "02_sentinel2", "s2_20250816_10m_6band.tif")):
            return candidate
    sys.exit(f"Data pack not found under {path}")


def gpkg_points(path: str, table: str) -> list[tuple[str, float, float, float | None]]:
    """Read point_id, x, y, s1_vv_diff_db from a GeoPackage without GDAL (GP header + WKB point)."""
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
        envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
        wkb = blob[8 + envelope:]
        x, y = struct.unpack(("<" if wkb[0] == 1 else ">") + "dd", wkb[5:21])
        out.append((str(pid), x, y, None if ref is None else float(ref)))
    return out


def track_cube(con, extent: dict, start: str, end: str, orbit: str, relative: int):
    cube = con.load_collection(
        "SENTINEL1_GRD", spatial_extent=extent, temporal_extent=[start, end], bands=["VV", "VH"],
        properties={"sat:orbit_state": lambda od: od == orbit, "sat:relative_orbit": lambda ro: ro == relative},
    )
    # CDSE openEO offers sigma0-ellipsoid; terrain effects cancel in a same-track change.
    return cube.sar_backscatter(coefficient="sigma0-ellipsoid").reduce_dimension(dimension="t", reducer="median")


def to_grid_db(src_path: str, profile: dict) -> np.ndarray:
    with rasterio.open(src_path) as src:
        out = np.full((2, profile["height"], profile["width"]), np.nan, dtype=np.float32)
        for band in (1, 2):
            reproject(rasterio.band(src, band), out[band - 1], src_transform=src.transform, src_crs=src.crs,
                      dst_transform=profile["transform"], dst_crs=profile["crs"], resampling=Resampling.bilinear,
                      src_nodata=src.nodata if src.nodata is not None else 0, dst_nodata=np.nan)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(out > 0, 10 * np.log10(out), np.nan).astype(np.float32)


def fetch(con, extent, start, end, orbit, relative, folder, profile):
    tif = os.path.join(folder, "openEO.tif")
    if not os.path.isfile(tif):  # resume: reuse finished downloads
        job = track_cube(con, extent, start, end, orbit, relative).create_job(
            title=f"LandWatch S1 {orbit[:3]} {relative} {start[:4]}", out_format="GTiff")
        job.start_and_wait()
        paths = job.get_results().download_files(folder)
        tif = next(str(p) for p in paths if str(p).lower().endswith((".tif", ".tiff")))
    return to_grid_db(tif, profile)


def window_median(arr, transform, x, y, half=1):
    col, row = ~transform * (x, y)
    win = arr[max(0, int(row) - half):int(row) + half + 1, max(0, int(col) - half):int(col) + half + 1]
    return float(np.nanmedian(win)) if np.isfinite(win).any() else float("nan")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--pack", default="data/new-tashkent")
    parser.add_argument("--out", default="layers/s1_change_2023_2025.tif")
    parser.add_argument("--tracks", default=DEFAULT_TRACKS, help="comma list of ORBIT:relative_orbit")
    parser.add_argument("--window", default="07-15:09-15", help="MM-DD:MM-DD around the mid-August S2 dates")
    parser.add_argument("--keep", default="s1_raw_tracks", help="folder for raw downloads (git-ignored; reused on rerun)")
    args = parser.parse_args()

    import openeo

    pack = find_pack(args.pack)
    with rasterio.open(os.path.join(pack, "02_sentinel2", "s2_20250816_10m_6band.tif")) as ref:
        profile = {"crs": ref.crs, "transform": ref.transform, "width": ref.width, "height": ref.height}
        b = ref.bounds
    pad = 200
    extent = {"west": b.left - pad, "south": b.bottom - pad, "east": b.right + pad, "north": b.top + pad, "crs": 32642}
    dev = gpkg_points(os.path.join(pack, "04_validation", "dev_examples.gpkg"), "dev_examples")

    print(f"Connecting to {BACKEND} (a browser login link may be shown) ...", flush=True)
    con = openeo.connect(BACKEND).authenticate_oidc()
    m0, m1 = args.window.split(":")
    changes, used = {}, []
    for spec in args.tracks.split(","):
        orbit, relative = spec.split(":")
        relative = int(relative)
        layers = {}
        try:
            for year in (2023, 2025):
                folder = os.path.join(args.keep, f"{orbit.lower()}_{relative}_{year}")
                os.makedirs(folder, exist_ok=True)
                print(f"{orbit} track {relative}, {year}-{m0}..{year}-{m1} ...", flush=True)
                layers[year] = fetch(con, extent, f"{year}-{m0}", f"{year}-{m1}", orbit, relative, folder, profile)
        except Exception as error:  # a track with no scenes in one year is skipped, not fatal
            print(f"  skipping track {spec}: {error}", flush=True)
            continue
        delta = layers[2025] - layers[2023]
        changes[spec] = delta
        used.append(spec)
        print(f"  track {spec}: coverage {np.isfinite(delta[0]).mean() * 100:.1f}%, "
              f"median dVV {np.nanmedian(delta[0]):+.2f} dB, sd {np.nanstd(delta[0]):.2f}", flush=True)
    if not changes:
        sys.exit("No track produced data. Nothing written.")

    stack = np.stack([changes[k] for k in used])          # tracks x 2 x H x W
    count = np.isfinite(stack[:, 0]).sum(0).astype(np.int16)
    with np.errstate(invalid="ignore"):
        mean = np.nanmean(stack, axis=0)                   # 2 x H x W

    # If the back-end ignored the relative-orbit filter, tracks of one direction would be identical.
    for direction in ("ASC", "DESC"):
        same = [k for k in used if k.startswith(direction)]
        if len(same) == 2:
            x, y = changes[same[0]][0][::5, ::5].ravel(), changes[same[1]][0][::5, ::5].ravel()
            ok = np.isfinite(x) & np.isfinite(y)
            if ok.any() and np.corrcoef(x[ok], y[ok])[0, 1] > 0.98:
                print(f"WARNING: {same[0]} and {same[1]} are nearly identical; the relative-orbit filter may be ignored.")
    asc = [k for k in used if k.startswith("ASC")]
    desc = [k for k in used if k.startswith("DESC")]
    if asc and desc:
        a = np.nanmean(np.stack([changes[k][0] for k in asc]), 0)[::5, ::5].ravel()
        d = np.nanmean(np.stack([changes[k][0] for k in desc]), 0)[::5, ::5].ravel()
        m = np.isfinite(a) & np.isfinite(d)
        corr = float(np.corrcoef(a[m], d[m])[0, 1])
        print(f"Ascending vs descending dVV correlation: {corr:+.2f} (independent geometries; > 0.3 expected)")
    print("Development points, dVV dB (pack reference vs this layer, 3x3 and 7x7 medians):")
    for pid, x, y, refv in dev:
        print(f"  {pid}: ref {('%+.2f' % refv) if refv is not None else '  n/a'}   "
              f"3x3 {window_median(mean[0], profile['transform'], x, y):+.2f}   7x7 {window_median(mean[0], profile['transform'], x, y, 3):+.2f}")

    out = np.where(np.isfinite(mean), np.round(np.clip(mean, -30, 30) * 100), NODATA).astype(np.int16)
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    meta = {"driver": "GTiff", "dtype": "int16", "count": 3, "nodata": NODATA, "compress": "deflate", "predictor": 2,
            "tiled": True, "blockxsize": 256, "blockysize": 256, **profile}
    with rasterio.open(args.out, "w", **meta) as dst:
        dst.write(out[0], 1); dst.write(out[1], 2); dst.write(np.where(count > 0, count, NODATA).astype(np.int16), 3)
        dst.set_band_description(1, "VV change 2025-2023, dB x100, mean over tracks")
        dst.set_band_description(2, "VH change 2025-2023, dB x100, mean over tracks")
        dst.set_band_description(3, "number of tracks")
        dst.update_tags(source="Copernicus Sentinel-1 GRD IW, CDSE openEO sar_backscatter sigma0-ellipsoid, per-track temporal median",
                        tracks=",".join(used), window=args.window)
    print(f"Wrote {args.out} from {len(used)} tracks: {', '.join(used)}")


if __name__ == "__main__":
    main()
