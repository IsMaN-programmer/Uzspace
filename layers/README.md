# Derived layers

Seasonal NDVI, Sentinel-1 change and GHSL 2018 built-up layers, plus SYNTHETIC approval records for the optional demo (last section).

## Seasonal NDVI layers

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

## Sentinel-1 change layer

`s1_change_2023_2025.tif` (int16, same grid): band 1 = VV change 2025 - 2023 in dB × 100, band 2 = VH change, band 3 = number of tracks. Built by `scripts/fetch_s1_backscatter.py` on the Copernicus Data Space Ecosystem (openEO): Sentinel-1 GRD IW, calibrated sigma0, temporal median 15 July to 15 September of each year, change computed per relative orbit (ascending 71 and 173, descending 78 and 151) and averaged. Used for ranking and confidence only: a site median rise of at least +2 dB confirms new structures. Contains modified Copernicus Sentinel data (2023, 2025).

## GHSL 2018 built-up layer

`ghsl_built_s_2018.tif` (uint8, same grid): Copernicus GHS-BUILT-S R2023A, epoch 2018, built-up surface in m² per 10 m cell (0 to 100), 255 = no data. Made by `scripts/fetch_ghsl_built.py`, which reads only the pilot window of the global 10 m file on the AWS Open Data bucket `jrc-ghsl` (World Mollweide) and resamples it (average) onto the pack grid; it falls back to the JRC tile R5_C24 if range reads fail. Before writing, it checks the result against the pack's OSM buildings (77.6% of OSM building pixels have at least 25 m² of built-up surface). Used as "already built before period 1" context only. Citation: Pesaresi, M., Politis, P. (2023), GHS-BUILT-S R2023A, European Commission, Joint Research Centre.

```bash
python3 scripts/fetch_ghsl_built.py --pack data/new-tashkent
```

## SYNTHETIC approval records (optional extension, demo data only)

`approvals_SYNTHETIC.gpkg` (layer `approvals_SYNTHETIC`, EPSG:32642) holds 300 **SYNTHETIC** construction-approval records made by `scripts/make_synthetic_approvals.py` (fixed seed 2026). They are **not real records**: the challenge supplies none, and the brief allows synthetic records for a workflow demonstration only. Every record has `data_label = SYNTHETIC`; there are no names, owners or cadastral identifiers.

- Fields: `record_id` (SYN-0001 …), `data_label`, `record_type`, `approved_use`, `issued`, `valid_until`, `generator`, polygon.
- `generator` says how each record was made: `demo_cover` / `demo_partial` (120 records drawn around a random sample of candidate sites, half from the top 500, so the demo shows every match state) or `background` (180 records placed at random next to OSM residential, tertiary and unclassified roads, independent of the detection). About 15% are issued after 16 Aug 2025.
- The validation and development points are not used.

The check never changes status (always `requires_review`), rank, score or any submission metric, and a missing or unmatched record is never evidence that a site is unpermitted. Delete the file to switch the check off.

```bash
python3 scripts/make_synthetic_approvals.py data/new-tashkent outputs/candidate_sites.gpkg
```
