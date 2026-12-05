# Extra input layers

`s2_maxndvi_2026_aprjul.tif` is the same product for 2026-04-01 to 2026-07-31 (follow-up season). A pixel green (max NDVI >= 0.50) in both springs is treated as an ongoing crop cycle and lowers the site's priority; detection is not changed. Build it with `python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent --start 2026-04-01 --end 2026-07-31 --out layers/s2_maxndvi_2026_aprjul.tif`.

`s2_maxndvi_2025_aprjul.tif` is the 2025 re-greening layer used by the detector (optional; the pipeline falls back to the two-date method when it is missing).

- Band 1: maximum NDVI x 10000 over clear Copernicus Sentinel-2 L2A observations, tile 42TWL, 2025-04-01 to 2025-07-31 (all before the 2025-08-16 comparison scene). `-32768` = no clear observation.
- Band 2: number of clear observations (SCL classes 4, 5, 7).
- Grid: identical to the data pack (EPSG:32642, 10 m, 2359 x 2234, origin 528430 / 4578910).
- Source: Microsoft Planetary Computer STAC, Processing Baseline offset (-1000 DN) removed; the script verifies its scaling against the pack's own 2025-08-16 scene before writing.

Regenerate:

```bash
python3 -m pip install -r scripts/requirements.txt
python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent
```

Set `LANDWATCH_SEASONAL_MODE` to `exclude` (default: pixels green in Apr-Jul 2025 are not candidates), `rank` (keep them, rank lower) or `off`.

Contains modified Copernicus Sentinel data (2025).
