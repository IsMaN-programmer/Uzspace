# LandWatch: Construction Change Review Queue (New Tashkent)

LandWatch compares two same-season Sentinel-2 L2A scenes of the New Tashkent pilot (17 August 2023 and 16 August 2025), groups changed pixels into candidate sites, and ranks them into a review queue for field officers, using Sentinel-2 time series and Sentinel-1 radar as supporting evidence. It runs offline as a desktop app (Electron, React, TypeScript) or as a command-line pipeline that writes the submission files in `outputs/`.

**Every alert has status `requires_review`.** Satellite imagery shows physical surface change only. It cannot establish whether construction is permitted, and LandWatch never identifies owners or individuals.

## Results at a glance

| | Value |
|---|---|
| Candidate sites after the 1,000 m² MMU | **5,758** |
| Total candidate area (EPSG:32642) | **86,952,800 m² (8,695.28 ha)** |
| Sites the seasonal test marks as an ongoing crop cycle (green in spring 2025 *and* spring 2026), ranked low | 4,261 sites, 7,122 ha (82% of the area) |
| Sites with a Sentinel-1 structure signal (site median VV rise ≥ +2 dB) | 134 |
| `confidence = high` | 266 sites, 279.9 ha |
| Context from Copernicus GHSL 2018 (already built-up?) | expansion onto land not built-up in 2018: 4,840 sites, 96.8% of the area · edge: 545 · infill or redevelopment: 373. Top 100: 72 / 15 / 13 |
| Review hotspots inside sites of 10 ha or more | 228 hotspots in 82 of the 162 large sites; the other 80 have no part where two construction signals agree |
| Change types | paved_surface 2,119 · earthworks 1,791 · building_footprint 1,716 · road 60 · other 72 |
| 26-point sample check | Supported 6 · False positive 0 · Missed 4 · Correctly unchanged 10 · Uncertain 6 |
| Team visual audit of the top 20 (not official labels) | 17 consistent with construction, 3 uncertain, 0 likely not construction |

The site count and area are a candidate list for review, not an estimate of construction or of unpermitted building. Most of the area is agricultural transition that the queue deliberately ranks low (see [False positives](#4-false-positives-agriculture-and-bare-soil)).

## Outputs

All files are in `outputs/` and share the same `site_id`s.

| File | Contents |
|---|---|
| `summary_metrics.csv` | Template rows: site count, total area in m² and ha, the 5 diagnostic counts; plus `review_hotspots_count` |
| `review_queue.csv` | All 5,758 sites. Template columns in order (`site_id, lat, lon, area_m2, period_1, period_2, priority_rank, priority_reason, status, evidence_note`), then `change_type, confidence, sensors_used, priority_score` and the metrics behind the score, including `s1_vv_change_db`, `radar_confirmed`, `hotspot_count`, `built_2018_share` and `built_context` |
| `review_hotspots.csv` | Where to start inside large sites: up to 5 hotspots per site of 10 ha or more, with `site_id, site_rank, hotspot, lat, lon, area_m2, bright_non_soil_share, not_crop_cycle_share, s1_vv_change_db, signals`. Guidance only; the site polygons are unchanged |
| `approval_matching_SYNTHETIC.csv` | **Optional demo with SYNTHETIC records, not real.** One row per site: `site_id, priority_rank, data_label (SYNTHETIC), synthetic_match, synthetic_overlap_share, synthetic_record_ids, note, status`. Never changes status, rank or any metric (see section 8) |
| `review_queue.geojson` | Same queue with polygons, WGS 84 |
| `candidate_sites.gpkg` | All site polygons, EPSG:32642, with `site_id, area_m2, priority_rank, status, priority_reason, evidence_note, change_type, confidence, sensors_used, priority_score` |
| `field_pack/` | Field inspection pack for the top 50 sites: `field_inspection.gpx`, `field_inspection.geojson` (with empty inspection fields), printable `field_checklist.html` (section 9) |
| `validation_results.csv` | One row per validation point: `point_id, suggested_label, model_output, category`, then `site_id, site_rank, distance_to_nearest_site_m, stratum` |

`lat`/`lon` is a representative point strictly inside each polygon (at least 1 m from any edge); hotspot points are pixel centres inside their site (at least 5 m from any edge). All polygons are valid OGC geometries.

## Reproduce the outputs

Requirements: Node.js 22.13 or later (Windows, macOS or Linux).

1. **Get the data pack.** It is not stored in this repository. Download `uzspace_ch2_new_tashkent_pack.zip` (~97 MB) from the [Challenge 2 Local Data Pack folder](https://drive.google.com/drive/folders/1KKhV4coDRQB4NyWbzpXTvN5AMxkt22zZ) (also linked from [hackathon.uzspace.uz](https://hackathon.uzspace.uz)) and unzip it so that `data/new-tashkent/01_aoi/pilot_boundary.gpkg` exists. Unzipping to `data/new-tashkent/uzspace_ch2_new_tashkent_pack/...` also works. `data/` is git-ignored. To use a copy elsewhere, set `LANDWATCH_DATA_DIR`.
2. **Run:**
   ```bash
   npm ci
   npm run build
   npm run outputs      # replaces outputs/ on each run; takes a few seconds
   ```
   The derived layers in `layers/` (two seasonal NDVI layers of about 10 MB each, the Sentinel-1 change layer of about 16 MB, the GHSL 2018 built-up layer of about 1 MB, and the SYNTHETIC approval records) are committed, so the run is fully reproducible offline. They are not part of the data pack.
3. **Optional: rebuild the seasonal layers** from Copernicus Sentinel-2 L2A (internet needed, about 20 minutes each, no account):
   ```bash
   python3 -m pip install -r scripts/requirements.txt
   python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent
   python3 scripts/fetch_seasonal_ndvi.py --pack data/new-tashkent --start 2026-04-01 --end 2026-07-31 --out layers/s2_maxndvi_2026_aprjul.tif
   ```
   Before writing anything, the script downloads the pack's own 2025-08-16 scene again and checks that its corrected values match the pack (median |ΔDN| = 0). This catches the Processing Baseline 04.00 offset (+1000 DN), which would otherwise bias NDVI.
4. **Optional: rebuild the Sentinel-1 layer** on the EU's Copernicus Data Space Ecosystem (free account at [dataspace.copernicus.eu](https://dataspace.copernicus.eu); the login opens in your browser; about 30 minutes):
   ```bash
   python3 scripts/fetch_s1_backscatter.py --pack data/new-tashkent
   ```

5. **Optional: rebuild the GHSL 2018 built-up layer** (internet needed, about 1 minute, no account): `python3 scripts/fetch_ghsl_built.py --pack data/new-tashkent`

`node dist/server/cli.js development data/new-tashkent` prints the 8 development points with their site and seasonal metrics.

### Automated checks
`npm test` (after `npm run build`) runs 20 checks without the data pack (one only applies to an export with imported field results); GitHub Actions runs them, plus the geometry check, on every push (`.github/workflows/checks.yml`):
- **Brief rules:** every alert is `requires_review`; no output, UI text or generated reason contains "illegal" or "unpermitted"; no column identifies people or owners; the approval check uses SYNTHETIC records only and never changes the status.
- **Templates:** `review_queue.csv` starts with the template columns in order; `summary_metrics.csv` starts with the template rows in order.
- **Consistency:** unique site IDs and ranks 1..N; MMU 1,000 m²; points inside the pilot area; total area = sum of site areas; the 5 diagnostic counts match `validation_results.csv` (26 points, categories consistent with labels, flagged means within 10 m of its site); the GeoJSON and GeoPackage hold the same sites; each GeoPackage polygon's area matches `area_m2`; hotspots only in sites of 10 ha or more; the field pack holds the top of the queue, one GPX waypoint per form point, all `requires_review`.
- **Code:** polygon area and ring separation, hotspot grouping, field-result import (location check, unknown sites, ignored extra attributes).
- **Geometry** (`python tests/check_geometry.py`, needs shapely and pyproj): every polygon is valid OGC geometry and every queue point is strictly inside its polygon.

## Desktop app

**Windows installer:** download `LandWatch-Setup-1.1.0-x64.exe` from this repository's [Releases](../../releases) page. **From source:** `npm ci && npm run build && npm start`. On first launch the app builds full-resolution previews (about 10 seconds).

**Build the installer** (data pack in `data/new-tashkent`; the installer bundles it, the previews and `layers/`): on Windows `npm run package:win`; on Linux or macOS `npm run package:win-on-linux`, which skips editing the .exe resources so no Wine is needed (the installer then shows the default Electron icon). Output: `release/LandWatch-Setup-1.1.0-x64.exe`.

- **Map:** swipe a divider edge to edge between 2023 and 2025, with acquisition dates on the map, or show either image alone. Toggle **True colour / SWIR**: the SWIR false colour (B12·B08·B04) shows bare soil as pink-red, roofs and concrete as white-cyan and vegetation as green. Previews are at the native 10 m grid, and pixels are drawn sharp when zoomed in. Layers: pilot boundary, candidate sites, OSM roads and buildings, and SYNTHETIC approvals (off by default, with a banner). The selected site is always outlined, with its ID tag and numbered hotspots.
- **Run analysis**, then **Review Queue**: all sites by priority or area, with page controls (first, last, page number, 20 to 250 rows), search by site ID and filters for field visits, GHSL built-up context and the SYNTHETIC approval result. The site panel shows area, priority, location, change type, confidence, periods, sensors, radar change, built-up share in 2018, before/after thumbnails (true colour and SWIR, site outlined), any field visit, the SYNTHETIC approval check, hotspots, the priority reason, the evidence note and the `requires_review` status. "Open in review queue" from the map returns to the site's page.
- **Import field results:** load a filled `field_inspection.geojson` (section 9b); visits appear as chips under the status and in the site panel, with a location and Galileo evidence check. `docs/field_results_DEMO.geojson` holds 8 labelled DEMO visits for a demonstration.
- **Validation:** all 26 points, each with thumbnails. **Export** writes the same files as the command-line run (submission files, hotspots, SYNTHETIC approval check, field pack) plus `field_results.csv` when field results were imported.

**60-second demo path:** Run analysis → Map: swipe across the New Tashkent core and toggle SWIR → Review Queue: open CHG-001 (rank 1: 0.82 ha, 93% new bright surface, radar +8.0 dB, high confidence) and read its priority reason → CHG-274: Locate on map, numbered hotspots → Import field results with `docs/field_results_DEMO.geojson`, then CHG-001 (authenticated Galileo fix) and CHG-010 (recorded 89 m from the site) → Validation tab: 6 / 0 / 4 / 10 / 6.

## Method

### 1. Inputs and masking
- Sentinel-2B L2A 6-band stacks (B02, B03, B04, B08, B11, B12), reflectance = DN / 10000, NoData 65535, on the pack's 10 m EPSG:32642 grid (2359 × 2234 px).
- A pixel is used only if the SCL of **both** dates is 4 (vegetation), 5 (not vegetated) or 7 (unclassified). This drops 0.2% of the AOI; both scenes are 100% cloud-free.
- Indices: NDVI (B08, B04), NDBI (B11, B08), brightness = mean(B02, B03, B04, B11), visible = mean(B02, B03, B04), BSI = ((B11 + B04) − (B08 + B02)) / ((B11 + B04) + (B08 + B02)). Every ratio guards against division by zero.

### 2. Pixel change rule
A pixel is a change candidate if any of three transparent gates fires (2025 values unless marked Δ):

| Gate | Conditions | Targets |
|---|---|---|
| Clearing (strong) | NDVI ≤ 0.56, ΔNDVI ≤ −0.18, Δbrightness ≥ 0.021, \|ΔNDBI\| ≥ 0.064 | vegetation replaced by a bright surface |
| Hard surface (strong) | NDVI ≤ 0.265, brightness ≥ 0.167, Δbrightness ≥ 0.015, \|ΔNDBI\| ≥ 0.083 | already-bare land turning into a brighter, harder surface |
| Weak | NDVI ≤ 0.58, Δbrightness ≥ 0.011, and (ΔNDVI ≤ −0.13 and \|ΔNDBI\| ≥ 0.045, or NDVI ≤ 0.30, brightness ≥ 0.155 and \|ΔNDBI\| ≥ 0.065) | partial change at the edge of a strong cluster |

**Neighbourhood support:** a strong pixel is kept if at least 4 strong pixels lie in its 3×3 window, and a weak pixel if at least 6 do. This suppresses single-pixel co-registration and shadow noise.

### 3. Sites
- Kept pixels are grouped with **8-connectivity**, polygonized, and clipped to `01_aoi/pilot_boundary.gpkg`. Polygons below the **default MMU of 1,000 m²** (10 pixels) are removed. Nearby polygons are never merged, so each polygon is one `site_id`. All areas are computed in EPSG:32642.
- **Water filter:** a site whose mean 2025 NDVI is below 0 is open water (pond, canal, flooded pit) and is dropped, which removes 40 sites. This filter is applied per site, because a pixel mask also removed wet pixels inside dev earthworks point DEV-04.
- **Geometry:** pixel squares that touch only at a corner can make rings touch at a vertex. Those corners get a 1 mm notch, so every polygon is valid. Areas change by less than 0.001 m², and reported areas are computed before this step.

### 4. False positives: agriculture and bare soil
Two August images cannot separate a harvested field from a graded construction plot: both go from green to bright bare soil. In our first version, 19 of the top 20 sites were such fields, and #1 was a pond. LandWatch therefore adds **time**, using two seasonal layers built from the low-cloud Sentinel-2 L2A scenes of tile 42TWL (SCL-masked) (`scripts/fetch_seasonal_ndvi.py`, details in `layers/README.md`):

- `layers/s2_maxndvi_2025_aprjul.tif`: per-pixel maximum NDVI over 49 scenes, 1 April to 31 July 2025 (median 45 clear looks per pixel).
- `layers/s2_maxndvi_2026_aprjul.tif`: the same for 35 scenes, 1 April to 31 July 2026, the next growing season (median 33 clear looks per pixel).

What we found, and how we use it:
- Being green in spring 2025 alone does **not** separate the two cases here. 74% of the pilot grid was green then, and so were the sites containing 3 of the 4 development construction points, because fields were cleared for construction *during* the 2025 season. Excluding those pixels (tested as `LANDWATCH_SEASONAL_MODE=exclude`) dropped dev point DEV-03, so it was rejected.
- The **next season** separates them. A pixel green (max NDVI ≥ 0.50) in **both** spring 2025 and spring 2026 is still in a crop or vegetation cycle. A pixel that changed in 2025 and did not return to vegetation in 2026 stayed cleared or built.
- Use: **ranking only; detection is unchanged.** `cropCycleShare` (share of a site green in both springs) lowers the priority, and if it is 0.5 or more the site gets `confidence = uncertain` and the caveat "matches crop rotation or a paused site". Sites cleared during 2025 and still bare in 2026 get that fact in their reason. 4,261 sites (82% of the flagged area) fall in a two-spring crop cycle.
- **Other false-positive handling:** the water filter above; the SWIR view and SWIR thumbnails, so reviewers can tell soil from concrete; the 3×3 support rule against noise; and a darkening caveat ("possible demolition, regrading, wet soil or shadow, not necessarily a new build"). The `change_type` and caveats never claim a building where only bright ground is visible ("possible roofs or concrete", "can also be dry compacted ground, greenhouse film or stored materials").

### 5. Radar confirmation (Sentinel-1)
New buildings add double-bounce radar scattering, so VV backscatter rises; harvested or ploughed fields do not. `scripts/fetch_s1_backscatter.py` builds `layers/s1_change_2023_2025.tif` on the Copernicus Data Space Ecosystem (openEO):
- Sentinel-1 GRD IW, calibrated sigma0 (VV and VH), temporal median for 15 July to 15 September 2023 and 2025.
- The change is computed **per track**: each relative orbit (ascending 71 and 173, descending 78 and 151) is compared only with itself, so the viewing geometry is identical in both years. The four changes are then averaged. Mixing tracks in one composite blurred the change in our first attempt.
- Ascending and descending results agree (correlation +0.53). As a diagnostic only, the change correlates at +0.65 with the reference `s1_vv_diff_db` over the 26 validation points.

What it separates, at **site level** (median over a site's pixels):

| Site group | Median VV change | Sites with median ≥ +2 dB |
|---|---|---|
| Team-audited construction (top 20) | +2.2 dB | 9 of 16 |
| Stayed bare through spring 2026 | +0.1 dB | 18% |
| Ongoing crop cycle | −1.0 dB | 1.0% |

Use: **ranking and confidence only; detection is unchanged.** `radarTerm` = site median / 4 dB (0 to 1), and `radar_confirmed` = site median ≥ +2 dB on sites of at least 20 pixels. A confirmed site is not penalised for being green in both springs (27 sites, for example buildings among gardens), and confirmation can raise `confidence` to `high`. Radar drops are not used, because harvest also lowers VV. As a result, smooth new paving (which also lowers VV) only loses the radar bonus. At single pixels the radar is too noisy to add detections, so it does not recover the 4 missed buildings.

### 6. Prioritization
Each site gets a transparent score (weights fixed in `src/server/analysis.ts`; this is the version with all three layers):

| Term | Definition | Weight |
|---|---|---|
| structTerm | share of pixels that turned into a bright non-soil surface (Δvisible ≥ 0.025, BSI < 0.08, NDVI ≤ 0.55) / 0.3, capped at 1 | 0.25 |
| sizeTerm | log10(area / 1,000 m²) / 3, capped at 1 (0 at 0.1 ha, 1 at 100 ha) | 0.20 |
| brightTerm | mean Δvisible / 0.10, capped at 1 | 0.10 |
| roadTerm | 1 within 200 m of an OSM trunk/primary/secondary road, falling linearly to 0 at 2 km | 0.15 |
| persistTerm | 1 − cropCycleShare (did not return to a crop cycle by spring 2026) | 0.15 |
| radarTerm | site median Sentinel-1 VV change / 4 dB, 0 to 1 (sites of at least 20 pixels) | 0.15 |
| seasonalPenalty | 1 if cropCycleShare ≥ 0.5, unless radar confirms a structure | −0.30 |

Without the radar layer the weights are 0.30 / 0.25 / 0.15 / 0.15 / 0.15 and no radar term. Without the seasonal layers the pipeline falls back to a two-date score (0.35 struct, 0.25 size, 0.20 bright, 0.20 road, minus 0.30 for a field-sized green-to-bare-soil change with no structure evidence).

- **`priority_reason`** is generated for every site from its own numbers: its rank, area and change type, the strongest score contributions in order, its context (expansion into land vegetated in 2023, distance to a named road class, cleared during 2025 and still bare in 2026), and why it was ranked lower. All 5,758 reasons are distinct.
- **`evidence_note`** gives dates and sensors, mean NDVI 2023 → 2025, ΔNDBI, Δvisible, BSI, seasonal max NDVI and the Sentinel-1 VV/VH change, what was observed (including whether radar supports new structures), and up to two specific caveats.
  Sites of 10 ha or more also get "Inspect first: …" (the number of hotspots and the location and evidence of #1) or "No review hotspot: …" (see section 7).
- **`change_type`**:
  - `road`: principal-axis length ≥ 200 m, mean width ≤ 30 m, elongation ≥ 8
  - `building_footprint`: structure share ≥ 0.30 and Δvisible ≥ 0.05
  - `paved_surface`: structure share ≥ 0.15
  - `earthworks`: NDVI ≤ 0.30 and BSI ≥ 0.05
  - otherwise `other`
- **`confidence`**:
  - `uncertain`: a two-spring crop cycle, or area under 2,000 m²
  - `high`: did not return to a crop cycle (cropCycleShare < 0.2), Δvisible ≥ 0.03, and structure share ≥ 0.3, area ≥ 5 ha or radar confirmation; or radar confirmation with Δvisible ≥ 0.03 and structure share ≥ 0.15
  - otherwise `medium`
- **`sensors_used`** is `S2+S1` when the radar layer covers the site (all sites in the committed outputs), otherwise `S2`.

### 7. Review hotspots inside large sites
The brief's 8-connected rule makes a large connected change zone one site: the New Tashkent core (CHG-274) is a single 716 ha polygon, and the 162 sites of 10 ha or more hold 52% of the candidate area. Each of them also gets up to 5 **review hotspots**, so an officer knows where to start. One polygon per `site_id` is kept; hotspots never change detection, polygons, areas or ranks.

- **Hotspot pixel:** inside the site, at least 2 of 3 independent signals agree:
  - optical: it turned into a bright non-soil surface (the structure attribute of section 2)
  - time: it did not return to a crop cycle by spring 2026 (not green in both springs)
  - radar: Sentinel-1 VV rose by at least +2 dB

  With only Sentinel-2 available, the optical signal alone is used.
- **Hotspot:** an 8-connected group of hotspot pixels of at least 500 m² (half the MMU). Groups are ranked by pixels × mean number of agreeing signals; the best 5 are kept.
- **Location:** the centre of the member pixel nearest the group centroid, so it is always inside the site.

Result: 228 hotspots in 82 large sites. In CHG-274 the 5 hotspots (6.8 to 17.7 ha) sit on or next to the new building blocks and road crossings visible in 2025, with radar +3.7 to +4.5 dB, although the site as a whole has a radar median of −1.4 dB because most of it is freshly graded bare ground. The 80 large sites without a hotspot have a median crop-cycle share of 1.00 and a median radar change of −2.6 dB; their note says so, which suggests field-level change rather than construction. A visual check of 3 large sites with hotspots (CHG-014, CHG-073, CHG-209) and the 3 highest-ranked without (CHG-1214, CHG-1399, CHG-1427) found construction or clearing at every hotspot and crop fields in all three sites without one (a visual check, not official labels). The hotspot parameters (10 ha, 500 m², 2 of 3, top 5) are design choices, not fitted to any reference point.

### 8. Approval check (optional extension, SYNTHETIC records only)
The data pack has no approval records, so this is a **workflow demonstration with SYNTHETIC records**, as the brief allows. The records are labelled SYNTHETIC in the data file, every export row and the app, and they carry no names, owners or cadastral identifiers.

- **Records:** `layers/approvals_SYNTHETIC.gpkg`, 300 polygons made by `scripts/make_synthetic_approvals.py` (fixed seed). 120 are drawn around a random sample of candidate sites so that every match state appears in the demo; 180 are placed at random next to local roads, independent of the detection (117 of them overlap no candidate site: approved areas with no detected change). About 15% are issued after the second image date. See `layers/README.md`.
- **Check:** the share of each site covered by records valid between the two image dates (issued on or before 16 Aug 2025, still valid on 17 Aug 2023):
  - `covered`: 80% or more of the site (78 sites)
  - `partial`: 5% to 80% (89 sites)
  - `outside_period`: overlapped only by records not valid in that window (24 sites)
  - `none`: no record (5,567 sites)
- **Guardrails:** the result is context for the officer and nothing else. It never changes `status` (always `requires_review`), the rank, the score or any submission metric, and "no matching record" is never shown or exported as unpermitted. In the app it is a layer that is off by default (with a "SYNTHETIC … not real records" banner), a dashed "Approval check · SYNTHETIC demo" box in the site panel, and a queue filter. With real records, the same check would read an official file in place of the synthetic one.

### 9. Field inspection pack (optional extension)
`outputs/field_pack/` turns the top 50 sites of the queue into material an officer can take on a site visit (set `LANDWATCH_FIELD_TOP` for another number). The app writes the same pack with every export.
- `field_inspection.gpx`: one waypoint per site point and per review hotspot (55 in the committed outputs), for any GNSS receiver or phone.
- `field_inspection.geojson`: the same points with empty inspection fields (`visited_utc`, `observed`, `gnss_service`, `osnma_authenticated`, `horizontal_accuracy_m`, `photo_refs`, `inspection_notes`), ready for QField, QGIS or Mergin Maps.
- `field_checklist.html`: a printable sheet (about 25 A4 pages) with before/after images, the outline and numbered hotspots, the coordinates, the priority reason and a paper form for each site.

The brief recommends Galileo for inspection evidence in Uzbekistan: Galileo High Accuracy Service (under 20 cm, via E6-B or NTRIP) and Galileo OSNMA (authenticated position and time); EGNOS does not cover Uzbekistan. The form records which service the receiver used and whether OSNMA authenticated the fix; LandWatch does not verify OSNMA itself. Every point keeps `status = requires_review`, the sheets carry the same guardrail text as the app, and the form asks for physical observations only (no names, owners or people).

### 9b. Field results back in the queue
The loop closes in the app: after a visit, **Review Queue → Import field results** loads the filled `field_inspection.geojson` (from QField, QGIS or Mergin Maps).
- Only the inspection fields are read (`visited_utc`, `observed`, `gnss_service`, `osnma_authenticated`, `horizontal_accuracy_m`, `photo_refs`, `inspection_notes`); any other attribute in the file is ignored. Points without a visit time and an observation count as "not visited yet"; unknown site IDs and invalid values are reported, not imported.
- **Location check:** the recorded point (which the officer can move to the GNSS position) is measured against the site polygon. "Recorded inside the site" or "Recorded 89 m from the site: check the location" appears with the visit.
- **Evidence quality:** the visit shows the GNSS service, accuracy and OSNMA state, and marks "✓ authenticated Galileo fix" when a Galileo fix was OSNMA-authenticated.
- **In the queue:** a chip under the status (construction visible, earthworks only, no construction visible, no access), a "Field visits" filter (visited / not visited yet) and a "Field visit" box in the site panel. A newer visit of the same point replaces the older one; results are stored with the dataset and exported as `field_results.csv` with every app export.
- **Status never changes:** every site stays `requires_review`; a visit documents the ground, it does not decide legality.
- **Demo data:** `docs/field_results_DEMO.geojson` (made by `scripts/make_demo_field_results.py`) fills 8 of the top sites so the import can be shown. They are **DEMO records, not real visits**: each has `data_label = DEMO`, and the app tags them "DEMO record" and "· DEMO" in the queue.

### 10. Already built before period 1 (GHSL context)
The brief suggests pre-2023 settlement baselines as **context** ("already built before Period 1"), never as 2023 to 2025 change evidence. LandWatch uses Copernicus **GHS-BUILT-S R2023A, epoch 2018, 10 m** (built-up m² per 10 m cell, derived by the JRC from a Sentinel-2 composite), resampled onto the pack grid as `layers/ghsl_built_s_2018.tif` by `scripts/fetch_ghsl_built.py`. The script reads only the pilot window of the global cloud-optimised GeoTIFF and refuses to write the layer unless it lines up with the pack's OSM buildings (77.6% of OSM building pixels fall on GHSL cells with at least 25 m² of built-up surface).

- `built_2018_share`: share of the site's pixels with at least 25 m² of GHSL 2018 built-up surface.
- `built_context`: `expansion` (under 10%), `edge` (10 to 50%), `infill` (50% or more: infill or redevelopment inside an existing built-up area).
- **Result:** expansion 4,840 sites (8,419 ha, 96.8% of the candidate area), edge 545 (198 ha), infill 373 (79 ha). In the top 100: 72 expansion, 15 edge, 13 infill. A visual check of 4 infill and 4 expansion sites from the top 500 matched the classes: the infill sites sit inside the 2018 built-up outline, the expansion sites on fields and open land.
- **Use:** a sentence in each evidence note, a "Built in 2018" row in the site panel and a "Context" filter in the review queue, so an officer can work through expansion onto new land or through infill separately. It never changes detection, the score, the rank or the status. Change between 2018 and August 2023 is not in GHSL, so "not built-up in 2018" does not prove the land was empty in 2023.

## Parameters and how they were chosen

No threshold, MMU or weight was set using the 26 validation points.

| Parameter | Value | How it was chosen |
|---|---|---|
| SCL classes | 4, 5, 7 on both dates | Standard clear-land classes |
| Gate thresholds (section 2) | as listed | Set by hand on the **8 development points**, so that DEV-01 to 04 (construction) are flagged and DEV-05 to 07 (unchanged) are not. With about 15 thresholds on 8 points this is a fit, not an accuracy estimate; the sensitivity analysis below shows that the result does not hinge on the exact values. |
| Support rule | ≥ 4 / ≥ 6 strong pixels in 3×3 | Same development check; removes isolated pixels |
| MMU | 1,000 m² | Brief default and pack validation split |
| Site water filter | mean NDVI 2025 < 0 | Physical (water has negative NDVI). A pixel-level variant broke DEV-04 and was rejected. |
| Structure attribute | Δvisible ≥ 0.025, BSI < 0.08, NDVI ≤ 0.55 | DEV-01 (building): Δvisible 0.033, BSI −0.058; DEV-05/06/07 (unchanged): Δvisible 0.006 / 0.013 / 0.000. Tested as a detection gate, it added about 1,800 noisy sites (dry stubble can also reach BSI < 0.08), so it is used for ranking only. |
| Seasonal green level | max NDVI ≥ 0.50, ≥ 2 clear looks | Irrigated crops here reach 0.76 to 0.97 at canopy; bare or built land stays below 0.3. DEV-02 and DEV-04 (construction) peak at 0.20 and 0.07 in 2026. |
| Seasonal mode | `rank` | `exclude` dropped DEV-03, so it was rejected on the development points |
| Radar confirmation | site median VV ≥ +2 dB, ≥ 20 px | Physical (double bounce). +2 dB is at the 95th percentile of a 5×5 background median (+2.1 dB), and only 1.0% of crop-cycle sites reach it. Our layer does not reproduce the dev points' reference values one by one (DEV-01 and DEV-02 are small buildings, the hardest case for 10 m radar), so the dev points could not set this threshold; the background statistics did. |
| Score weights, road distances, size scale | as in section 6 | Design choices for a usable queue: structure evidence first, then size, then context. Checked visually on the top 20 (see validation). They do not affect the 26-point counts, which depend only on detection. |
| change_type, confidence rules | as in section 6 | Physical definitions (strip width at 10 m, soil-like versus non-soil surface) |

### Sensitivity analysis
`scripts/sensitivity.py` re-implements the detection stage exactly (it reproduces the committed 5,758 sites, 86,952,800 m² and the 6/0/4/10/6 counts). It varies each threshold by ±20%, the two support counts by ±1, and the MMU to 500 and 2,000 m². Full results are in [`docs/sensitivity.csv`](docs/sensitivity.csv); the run takes about 10 seconds.

| Finding | Evidence |
|---|---|
| The development check passes in **all 38 variants** | DEV-01 to 04 stay flagged and DEV-05 to 07 stay unflagged |
| The 26-point counts are unchanged in **36 of 38 variants** | The two exceptions (clearing \|ΔNDBI\| −20%, and all thresholds ×0.9) would flag one more construction point. We did **not** adopt them, because choosing a threshold from validation results would break the no-tuning rule. |
| Site count is stable | Most variants stay within ±5%. The largest changes are support for strong pixels +1 (−12.6%), clearing NDVI limit −20% (−10.7%), and hard-surface \|ΔNDBI\| (−6.1% / +7.6%). |
| The weak gate is nearly redundant | Its 7 thresholds change the site count by at most 0.1% |
| MMU changes the site count, not the area | 500 m²: 8,853 sites, 8,903 ha; 1,000 m²: 5,758 sites, 8,695 ha; 2,000 m²: 3,496 sites, 8,388 ha. The brief's default (1,000 m²) is kept. |

## Validation: 26-point sample check

Matching follows the brief: a point counts as flagged if it is inside a candidate polygon or within 10 m of one. Per-point results are in `outputs/validation_results.csv`.

| Category | Count | Examples |
|---|---|---|
| Supported detections | 6 | VAL-05 (new building) inside CHG-274, the 716 ha New Tashkent core zone: still non-vegetated in spring 2026 (max NDVI 0.06). VAL-08 (earthworks) inside CHG-1393. VAL-02 inside CHG-924. |
| False positives | 0 | None of the 10 unchanged points is flagged |
| Missed changes | 4 | VAL-01, 03, 04, 06, all `building_structure_change`, 38 to 71 m from the nearest site |
| Correctly unchanged | 10 | 8 stable vegetation and 2 stable urban points |
| Uncertain cases | 6 | VAL-21 flagged (CHG-4488), VAL-22 to 26 not flagged |
| **Total** | **26** | |

**Error analysis**
- **Missed buildings.** All four misses are new buildings on land that was already bare or mixed (VAL-01: brightness rose over 15 of 25 pixels, but |ΔNDBI| peaked at 0.058). Every gate needs a coincident NDBI shift, and the 3×3 support rule removes narrow or fragmented change: VAL-03 is a narrow corridor (1,700 m² reference patch), and VAL-04 is infill inside a village. We did not change thresholds to recover them (no-tuning rule). The reference file reports Sentinel-1 rises of +3.5 to +9.0 dB at these points, but our 10 m radar change shows only +0.0 to +2.6 dB there (7×7 median), too weak to add them without adding noise elsewhere. We therefore use radar for ranking, not detection.
- **Low-ranked supported points.** VAL-07, 09 and 10 (`major_earthworks_grading`) are flagged but rank 3,166 to 4,737. At these points, max NDVI was 0.77 to 1.00 in spring 2025 and 0.90 to 1.00 in spring 2026 (3×3 window), which is more consistent with an active crop cycle than with lasting grading. Development point DEV-03, with the same label, behaves the same way (0.86 / 0.84). Small-building points (VAL-02 to 04) are also green in both springs at this window, which is expected for buildings inside gardens and orchards, so we rank rather than delete. We recommend expert review of these reference labels.
- **Main false-positive mode.** The sample does not test it: none of the 10 unchanged points is a harvested field, so "0 false positives" must not be read as precision. We therefore also audited the queue itself.

**Tested and rejected: radar-led detection of buildings on bare ground** (`scripts/radar_bare_ground_experiment.py`, `docs/radar_experiment.csv`, `docs/radar_experiment_A.jpg`, `docs/radar_experiment_B.jpg`)

The misses above are structures on ground that was already bare, so we tested adding pixels where Sentinel-1 VV rose by at least 3 dB while the surface got brighter or less soil-like. Ploughing darkens soil and grading lowers VV, so this combination should point to new walls and roofs. The acceptance rule was fixed before any validation result was looked at: keep a variant only if all 8 development points stay correct **and** at least 70% of 30 randomly drawn new patches look like construction in a blind before/after visual check.

| Variant | New patches (≥ 10 px) | Blind check of 30 | Decision |
|---|---|---|---|
| A: VV ≥ +3 dB, Δvisible ≥ +0.02, NDVI 2025 ≤ 0.35 | 695 | 8 construction, 10 unclear, 12 not (27%) | rejected |
| B: bare in 2023 (NDVI ≤ 0.25, BSI ≥ 0.05), BSI fell ≥ 0.03, VV ≥ +3 dB, NDVI 2025 ≤ 0.30 | 338 | 13 construction, 6 unclear, 11 not (43%) | rejected |

The false patches were mostly villages (radar varies over existing roofs and trees), riverbeds, dirt tracks, greenhouses and bare hills; the real ones were mostly new blocks next to construction zones that are already flagged. Both variants keep the development points correct. For transparency, and only after the decision: either variant would have changed the 26-point counts to 7 / 0 / 3 / 10 / 6 (one more missed building found). We did not adopt them, because the rule was fixed in advance and adding about 190 to 250 sites at 27 to 43% precision would cost reviewers more than one recovered point is worth. Detection is unchanged.

**Team visual audit of the top 20** (our own check of the 10 m imagery; not official labels):
- **17 consistent with construction:** new buildings and roofs, several with radar rises of +3 to +11 dB (for example a new high-rise with visible shadows, part of a large new complex, a new building in the middle of a field), the 14.7 ha clearing with new structures, and a campus building.
- **3 uncertain:** a canal bank (radar +7.3 dB suggests a built structure such as canal lining), a strip along a road, and a small cleared patch.
- **0 likely not construction.** The two false positives of the previous version (a field strip and a riverbed change) dropped to ranks 50 and 36. Paved surfaces such as the airfield strip and apron, and the stadium, moved to ranks 39 to 62, because smooth paving lowers radar backscatter.
- For comparison, the first version's top 20 contained 19 harvested or ploughed fields plus a pond.

**Limitations of the sample check**
- The validation labels come from the same Sentinel-2 pair (with Sentinel-1A RTC QA) and are marked `expert_verified = False`. The check therefore measures **agreement with image-based reference labels**, not field-verified ground truth.
- 26 points describe the checked sample only. They are not an area-wide accuracy estimate and say nothing about the overall scale of construction or of unpermitted building.

## Limitations
- **Sentinel-1 is used for ranking only.** At 10 m, sigma0 medians are too noisy for pixel detection, so structures on already-bare land are still under-detected (the 4 missed buildings). The back-end offers sigma0 rather than terrain-flattened gamma0; terrain effects cancel in a same-track change over this mostly flat pilot. Smooth new paving lowers backscatter and therefore gets no radar bonus.
- **Spectral ambiguity.** The gate thresholds are a hand fit to 8 development points, and bright dry ground, greenhouse film or stored materials can look like new surfaces at 10 m.
- **Seasonal layers.** The 2026 layer uses imagery after the second observation period. It is used for ranking only, never for detection, and the review date (December 2026) makes it available. A field cleared for construction in mid-2025 and then replanted would be ranked low.
- **Large zones.** Sites are 8-connected components, so a large earthwork can form one polygon of several hundred hectares (the biggest is 716 ha). Review hotspots (section 7) point to where to start, but the polygon itself is still one site.
- **OSM context.** OSM buildings are a map layer only; "not in OSM" is never treated as evidence of anything.

## Changelog
- **v1 (baseline):** 3 gates and support rule; priority = mean spectral change plus an area term capped at 8 ha. Result: 5,798 sites; 19 of the top 20 were harvested fields and #1 was a pond; 2 generic reason strings; outputs not committed; data pack committed.
- **v2:**
  - data pack removed from git, outputs committed
  - site-level water filter
  - new transparent score with OSM road context
  - seasonal layers (2025 and 2026) for ranking, with the 2025-only and `exclude` variants rejected on development points
  - site-specific reasons, evidence caveats, `change_type`, `confidence`, `review_queue.csv`
  - per-point validation detail
  - full-resolution and SWIR previews, outlined thumbnails
  - valid geometries and strictly interior points (14 sites previously had their point on the polygon edge)

  Detection counts are unchanged except for removed water sites. A "structure" detection gate, designed after reviewing the validation misses, was tested and **rejected** because it added about 1,800 noisy sites and 2 false positives. It survives only as a ranking attribute and changes no validation count.
- **v2.1:** threshold sensitivity analysis (`scripts/sensitivity.py`, `docs/sensitivity.csv`). Sentinel-1 per-track VV/VH change (Copernicus Data Space, openEO) as ranking and confidence evidence; `sensors_used = S2+S1`; radar values in reasons, evidence notes and the app. Detection and the 26-point counts are unchanged. The first Sentinel-1 attempt, mixing tracks in one composite, was replaced by the per-track change. The pre-radar version is tagged `v2-before-s1`.
- **v2.2 (this version, app 1.1.0):** review hotspots inside sites of 10 ha or more (`src/server/hotspots.ts`, `outputs/review_hotspots.csv`, `hotspot_count`, "Inspect first" in evidence notes, numbered markers and an "Inspect first" list in the app). App fixes: the before/after divider reaches both edges, sites on the image edge can be centred, the site tag stays inside the map, and a run saved by an older method version is not reopened. Optional approval-check demo with SYNTHETIC records (`src/server/approvals.ts`, `scripts/make_synthetic_approvals.py`, `outputs/approval_matching_SYNTHETIC.csv`, app layer, panel and queue filter). Review queue pagination (first/last, page box, rows per page). Radar-led detection of buildings on bare ground tested and rejected (see Validation). Automated checks (`npm test`, `tests/check_geometry.py`, GitHub Actions). Field inspection pack (`src/server/fieldpack.ts`, `outputs/field_pack/`). Field results import with location and GNSS evidence checks (`src/server/fieldresults.ts`, `docs/field_results_DEMO.geojson`). GHSL 2018 "already built" context (`scripts/fetch_ghsl_built.py`, `layers/ghsl_built_s_2018.tif`, `built_2018_share`, `built_context`, site panel row, queue filter). Detection, polygons, ranks and the 26-point counts are unchanged.

## AI disclosure
- Claude (Anthropic, via claude.ai) was used to review the solution against the brief, to inspect imagery and outputs, to design and write the v2 code changes (ranking, seasonal layers, explanations, previews, geometry fixes), and to draft this README.
- Claude Code in VS Code was used to apply those changes, build, run the pipeline and commit.
- The team reviewed every change and ran and checked every result. Thresholds were never set from the validation points.

## Data, licences, attribution
- Contains modified Copernicus Sentinel data (2023, 2025, 2026). Sentinel-2 processed via Microsoft Planetary Computer; Sentinel-1 processed on the Copernicus Data Space Ecosystem (openEO). Free and open under the Copernicus Data Policy.
- Built-up context: Pesaresi, M., Politis, P. (2023): GHS-BUILT-S R2023A - GHS built-up surface grid, derived from Sentinel-2 composite and Landsat, multitemporal (1975-2030). European Commission, Joint Research Centre (JRC). Used under the European Commission reuse policy.
- Map context © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright).
- The challenge data pack is described in its own `README.md` and is not redistributed here.

## Repository layout
```
src/server/   analysis.ts (detection, scoring), explain.ts (reasons, labels), hotspots.ts, approvals.ts (SYNTHETIC demo), fieldpack.ts, fieldresults.ts, seasonal.ts, export.ts, preview.ts, geometry.ts
src/web/      React UI (map, queue, validation, export)
src/electron/ desktop shell
scripts/      fetch_seasonal_ndvi.py (seasonal layers), fetch_s1_backscatter.py (radar layer), sensitivity.py, make_synthetic_approvals.py, radar_bare_ground_experiment.py, fetch_ghsl_built.py, make_demo_field_results.py, requirements.txt
docs/         sensitivity.csv, radar_experiment.csv and its two contact sheets, field_results_DEMO.geojson
layers/       seasonal NDVI, Sentinel-1 change and GHSL 2018 built-up layers (derived), SYNTHETIC approval records (demo), all committed
outputs/      submission files
tests/        automated checks (npm test, check_geometry.py)
.github/      CI workflow
```
