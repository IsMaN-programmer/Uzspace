# Seasonal NDVI layers

Two derived layers used by LandWatch for **ranking only** (detection does not change). Both are optional: without them the pipeline falls back to its two-date score.

| File | Season | Scenes | Median clear looks per pixel |
|---|---|---|---|
| `s2_maxndvi_2025_aprjul.tif` | 2025-04-01 to 2025-07-31 (before the 2025-08-16 comparison scene) | 49 (scene cloud < 60%) | 45 |
| `s2_maxndvi_2026_aprjul.tif` | 2026-04-01 to 2026-07-31 (next growing season) | 35 (scene cloud < 30%) | 33 |

Format, identical for both:
- Band 1: maximum NDVI × 10000 over clear Copernicus Sentinel-2 L2A observations of tile 42TWL. `-32768` means no clear observation.
- Band 2: number of clear observations (SCL classes 4, 5, 7).
- Grid: identical to the data pack (EPSG:32642, 10 m, 2359 × 2234, origin 528430 / 4578910), int16, deflate.
- Source: Microsoft Planetary Computer STAC. The Processing Baseline offset (-1000 DN) is removed, and the script checks its scaling against the pack's own 2025-08-16 scene before writing (median |ΔDN| = 0).

How they are used: a pixel green (max NDVI ≥ 0.50) in **both** springs is treated as an ongoing crop or vegetation cycle. The share of a site in that state (`cropCycleShare`) lowers its priority, and if it is 0.5 or more the site gets `confidence = uncertain`. Being green in spring 2025 alone is not used as evidence of harvest, because fields cleared for construction during 2025 were also green that spring.

Regenerate (internet needed, about 20 minutes each, no account):

```bash
python3 -m pip install -r scripts/requirements.txt
python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent
python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent --start 2026-04-01 --end 2026-07-31 --max-cloud 30 --out layers/s2_maxndvi_2026_aprjul.tif
```

`LANDWATCH_SEASONAL_MODE` is `rank` by default. `exclude` (pixels green in spring 2025 are not candidates) was tested and rejected because it dropped development construction point DEV-03. `off` ignores both layers.

Contains modified Copernicus Sentinel data (2025, 2026).
