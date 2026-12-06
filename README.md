# LandWatch — New Tashkent

LandWatch is a browser application for reviewing satellite-observed construction changes in the New Tashkent pilot. A browser worker opens GeoTIFF and GeoPackage files, performs the analysis, and prepares the exports. The satellite ZIP and files selected for analysis stay on the user's device.

**Live demo:** [https://uzspace.vercel.app](https://uzspace.vercel.app)

## Team & Roles

- **Team Name:** LandWatch
- **Selected Challenge:** Challenge 2 — Satellite-observed construction change review (New Tashkent, Uzbekistan)

| Name | Role | Responsibilities |
|---|---|---|
| Sardor Ismanov | Designer | Interface and visual system for **Map**, **Review Queue**, **Validation**, **Export** and **Online Map**; legend, layer and candidate colour coding; EN/RU/UZ typography and theme; slide and video visuals. |
| Asadullo Muxtorov | Developer | Application architecture (React, Vite, Electron); browser worker pipeline for GeoTIFF, GeoPackage and SCL masks; online scanning through Element 84 Earth Search; export generation (`summary_metrics.csv`, `validation_results.csv`, `review_queue.geojson`, `candidate_sites.gpkg`); reproducibility. |
| Asilbek Xamidov | Tester | Validation of all 26 reference points at 10 m tolerance; review-queue sample checks; export schema checks and vector/raster area cross-checks; cropland-hectare and clipped-road checks; fresh-clone reproduction test; browser and desktop viewer testing. |
| Mukhammadjon Nosirov | Presenter | Pitch and Q&A lead; project narrative; slides and 3-minute video; demo script; final submission. |
| Hayotbek Ashurboyev | Researcher | Detector method: reflectance, brightness and SWIR/NDBI criteria, SCL masking, cropland and September vegetation context; eight development examples; threshold justification; known limitations; data sources and licences. |

## 60-second demo path

The live site runs the interface and the Online Map. Local analysis still uses the organizer's ZIP or an extracted data folder selected on your device; the scenes are not uploaded.

1. Open the site and load the data you want to review: use **Data → Open ZIP** or **Select data folder** for the official pack, **Open GeoTIFF files** for your own aligned Sentinel-2 scenes and SCL masks, or **Online Map** to scan another area.
2. On **Map**, use **Before**, **Compare** and **After**; drag the divider or focus it and use the arrow keys to inspect both acquisition dates. The date labels come from the loaded scenes.
3. Press **Run analysis**. The browser worker reads the local rasters, compares the scenes, groups candidate sites and checks the reference points.
4. Open **Review Queue** and select the top-ranked site (`CHG-001`). Read its area, priority reason and evidence, then use **Locate on map** to inspect it.
5. Open **Validation**. The official pack produces **6 supported detections, 0 false positives, 4 missed changes, 10 correctly unchanged controls and 6 uncertain cases**.
6. Open **Export → Export all** to download the four competition outputs as one ZIP.

## Use the website

1. Open **Data → Open ZIP** and choose the organizer's data pack archive, or use **Select data folder** and choose the extracted data pack folder. [Challenge 2 Local Data Pack](https://drive.google.com/drive/folders/1KKhV4coDRQB4NyWbzpXTvN5AMxkt22zZ)
2. Drag the divider on **Map** to compare the two acquisition dates. Use **Run analysis** to mark candidates. Use **Review Queue** for site evidence and **Validation** to see the reference points.
3. Select **Export → Export all** to download a ZIP containing the four competition outputs.

**Open GeoTIFF files** accepts your own two aligned Sentinel-2 L2A scenes and their two SCL masks on the same 10 m EPSG:32642 grid. Name the six-band stack and the SCL mask with the actual acquisition date in the required filename pattern; the scene order and labels come from the filenames. The official pack includes the pilot boundary, road and building layers, and reference points.

The dataset and generated local context are read from the local data folder when working from source. Git ignores the local data folder and the organizer's archive. The archive's own README lists the source files and their provenance.

## Online Map

Enter latitude followed by longitude, for example `41.2875, 69.4563`, to center the search on that point and create a selection around it. After a scan, **Before**, **Compare**, and **After** show the acquired scenes inside the selection. Drag the divider in **Compare** or focus it and use the arrow keys. **Layers** controls the outline, candidates, roads, and buildings. The street and building overlays use [OpenStreetMap vector tiles](https://www.openstreetmap.org/copyright) at detail zooms.

The annual EOX Sentinel-2 cloudless 2024 mosaic supports pan, zoom and area selection. Select a rectangle with sides between 100 m and 5 km, or use **Use map centre** for a 1.6 km square. Set the dates and click **Scan area**. The app searches Element 84 Earth Search within five days of each date for two observations covering the entire selection on the same Sentinel grid. It compares up to five nearest candidate pairs using the local SCL masks, requires at least 60% jointly usable land, then reads six spectral bands directly from cloud-optimized GeoTIFFs. Polygons, RGB thumbnails, actual acquisition dates, usable area fraction and a WGS 84 GeoJSON download appear in the inspector. The scanner uses the scene's UTM CRS. Scans in New Tashkent also use the local land-cover layer where it overlaps the selection. The September vegetation check applies to the official August scene pair. Keep dates in the same season for easier interpretation.

The map assistant can explain the detector and summarize the latest scan in the browser. Interface language (English, Russian, Uzbek Latin) and theme persist across launches. [Satellite mosaic license and attribution](https://s2maps.eu/) · [Earth Search catalog](https://earth-search.aws.element84.com/v1)

## Dependencies

**Runtime:** Node.js 24 or later and npm. There is no Python or R runtime; all local geospatial processing is implemented in TypeScript. Local analysis requires the Challenge 2 data pack, which is not committed to the repository. The Online Map needs internet access.

### Application dependencies

| Package | Version | Used for |
|---|---|---|
| `react`, `react-dom` | ^19.2.0 | User interface |
| `react-router-dom` | ^7.9.5 | Map, Review Queue, Validation, Export and Online Map routes |
| `@tanstack/react-query` | ^5.90.5 | Application state, scans and remote requests |
| `leaflet` | ^1.9.4 | Online Map basemap, imagery and selection |
| `geotiff` | 2.1.4-beta.0 | Reading Sentinel-2 GeoTIFF bands and SCL masks |
| `sql.js` | ^1.13.0 | Reading GeoPackage/SQLite layers in the browser |
| `proj4` | ^2.15.0 | EPSG:32642 ↔ WGS 84 coordinate conversion |
| `polygon-clipping` | ^0.15.7 | Union, clipping and vector geometry assembly |
| `fflate` | ^0.8.2 | Opening ZIP packs in the browser |
| `pngjs` | ^7.0.0 | Generating before/after preview PNGs |
| `@mapbox/vector-tile`, `pbf` | ^2.0.4, ^4.0.1 | Decoding OpenStreetMap vector tiles |
| `zod` | ^4.1.12 | Validating dataset and context metadata |
| `axios` | ^1.12.2 | HTTP requests between the UI and local server |
| `express`, `helmet` | ^5.1.0, ^8.1.0 | Local API server and security headers |
| `@prisma/client` | 6.19.0 | Local scan history and saved preferences |

### Development and build dependencies

| Package | Version | Used for |
|---|---|---|
| `typescript` | ~5.9.3 | Type checking the browser and Node code |
| `vite` | ^7.2.2 | Web development server and production build |
| `electron` | ^42.0.0 | Desktop shell |
| `electron-builder` | ^26.0.12 | Windows installer packaging |
| `prisma` | 6.19.0 | Generating the SQLite client (`npm run generate`) |
| `@types/node`, `@types/react`, `@types/react-dom`, `@types/express`, `@types/leaflet`, `@types/pngjs`, `@types/sql.js` | matching versions | TypeScript declarations |

### External data and services

| Source | Use |
|---|---|
| Challenge 2 Local Data Pack | Sentinel-2 L2A scenes, SCL masks, pilot boundary, OSM context and reference points; read locally |
| [Element 84 Earth Search](https://earth-search.aws.element84.com/v1) | Sentinel-2 STAC search and cloud-optimized GeoTIFF bands for the Online Map |
| [EOX Sentinel-2 cloudless 2024](https://s2maps.eu/) | Annual mosaic basemap |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Roads, buildings and vector tiles (ODbL) |
| [ESA WorldCover](https://esa-worldcover.org/en/data-access) | Land-cover context (CC BY 4.0) |
| [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) | Supplemental building footprints (CDLA Permissive 2.0) |
| OpenAI Responses API | Optional key for open-ended map-assistant questions; not required for analysis |

## Method and validation

### Inputs and masking

- New Tashkent pilot boundary from `01_aoi/pilot_boundary.gpkg`, with Sentinel-2B L2A dated 17 August 2023 and 16 August 2025.
- Six bands per date: B02 (blue), B03 (green), B04 (red), B08 (NIR), B11 (SWIR1) and B12 (SWIR2). Reflectance is `DN / 10000`; `65535` is NoData.
- The two scenes and their SCL masks must share the same 10 m EPSG:32642 grid. A pixel is used only when both SCL masks label it as vegetation (4), non-vegetated (5) or unclassified (7). Pixels outside those classes and pixels with missing reflectance are excluded.
- Indices: `NDVI = (B08 − B04) / (B08 + B04)`, `NDBI = (B11 − B08) / (B11 + B08)`, brightness = mean(B02, B03, B04, B11), and bare-soil ratio = `(B11 + B04) / (B08 + B02)`.

### Pixel change rule and parameters

**All detection gates and support thresholds in this table were tuned only on the 8 development points in `04_validation/dev_examples.gpkg`. The MMU and match tolerance follow the brief. The 26 validation points were held out and read only after the final polygons were produced.**

| Parameter | Value | Basis |
|---|---|---|
| SCL classes | 4, 5 and 7 on both dates | Standard clear-land classes |
| Clearing gate | NDVI ≤ 0.56, ΔNDVI ≤ −0.18, Δbrightness ≥ 0.021, \|ΔNDBI\| ≥ 0.064 | 8 development points |
| Hard-surface gate | NDVI ≤ 0.265, brightness ≥ 0.167, Δbrightness ≥ 0.015, \|ΔNDBI\| ≥ 0.083 | 8 development points |
| Grading gate | NDVI ≤ 0.30, ΔNDVI ≤ −0.18, Δbrightness ≥ 0.080, no September regrowth | 8 development points |
| Darkening/paving gate | SCL 5 on both dates, non-cropland, before NDVI < 0.28 and after NDVI < 0.22, brightness 0.045–0.16, Δbrightness ≤ −0.045, \|ΔNDBI\| ≥ 0.055, B11 and B12 each < 73% of the before value, green < NIR, \|blue−red ratio\| < 0.22 | 8 development points |
| Weak/edge gate | NDVI ≤ 0.58, Δbrightness ≥ 0.011, and either (ΔNDVI ≤ −0.13 and \|ΔNDBI\| ≥ 0.045) or (NDVI ≤ 0.30, brightness ≥ 0.155 and \|ΔNDBI\| ≥ 0.065) | 8 development points |
| Bright clearing edge | NDVI ≤ 0.31, ΔNDVI ≤ −0.15, Δbrightness ≥ 0.070 | 8 development points |
| Core support | A strong pixel needs ≥ 4 strong pixels (including itself) in its 3×3 window; a weak pixel needs ≥ 6 | 8 development points |
| One-pixel growth | A dense core can grow by one pixel when ≥ 3 core neighbours agree within Δbrightness 0.037 and ΔNDVI 0.15 | 8 development points |
| Minimum mapped area | 1,000 m² (10 pixels) | Brief default, checked on development points |
| Reference match tolerance | 10 m | Brief |

The rule is a hand fit to a small development set, not an accuracy estimate. About 15 thresholds on 8 points leave room for overfitting; the held-out validation check and the documented limitations are the guardrails.

### Field-context and ranking parameters

These rules separate likely crop-cycle changes from the review queue and order the remaining sites. They are design choices, checked on the development points; they do not change the pixel gates above.

| Parameter | Value | Basis |
|---|---|---|
| September regrowth | Cropland class 40 with scaled September NDVI − 1.01 ≥ 0.48 and at least 0.19 above the August NDVI | Development points and seasonal context |
| Crop transition | Cropland share ≥ 0.60, Δbrightness < 0.078, and either soil-like share ≥ 0.30 or (ΔNDVI < −0.16 and ΔNDBI > 0.06) | Development points |
| Harvest pattern | Cropland share ≥ 0.42, dense pre-event vegetation ≥ 0.78, ΔNDVI ≤ −0.35, ΔNDBI ≥ 0.08 and exposed-soil share ≥ 0.60 | Development points |
| Field-like site | Seasonal regrowth, crop transition or harvest pattern, or uniform field share ≥ 0.40 with Δbrightness < 0.078 | Development points |
| Ranking score | `min(evidence / pixels, 1.75) + log10(min(area, 300,000) / 1,000) × 0.24 − cropShare × (0.18 + 0.65 × denseVegetationShare)` | Design choice; checked on the top of the queue |

### Candidate sites, grouping and ranking

- Change pixels are grouped with **8-connectivity** (the full 3×3 neighbourhood, including diagonal neighbours). Each connected component becomes one candidate site. **Nearby polygons are never merged and no merge buffer or dilation is applied**, so a gap of one pixel produces two separate sites.
- Components are polygonized and clipped to the pilot boundary. Components below **1,000 m²** are removed. All areas are computed in EPSG:32642.
- A site whose spectral and land-cover pattern matches field work (harvest, tillage or a September regrowth check) is kept as map context in the `seasonal` list rather than the main review queue. This removes likely crop-cycle changes from the ranked queue.
- Priority combines mean spectral evidence (capped), a logarithmic area term and a cropland-overlap penalty: `min(evidence / pixels, 1.75) + log10(min(area, 300,000) / 1,000) × 0.24 − cropShare × (0.18 + 0.65 × denseVegetationShare)`.
- Every exported site has status `requires_review`. The queue is a review aid, not a construction or permit decision.

### Validation: 26-point sample check

A reference point counts as flagged when it lies inside a candidate polygon or within 10 m of one. With the organizer's ZIP, the browser analysis returns **5,719 candidates covering 88,588,300 m² (8,858.83 ha)**.

| Diagnostic category | Reference label | Map output | Count | Concrete example |
|---|---|---|---:|---|
| Supported detection | `construction_change` | flagged | **6** | `VAL-02` is flagged and returned as `requires_review`; `VAL-04`, `VAL-05`, `VAL-07`, `VAL-08` and `VAL-09` are also supported. |
| False positive | `unchanged` | flagged | **0** | No false-positive example exists in this sample: all ten unchanged controls, including `VAL-12`, stayed `not_flagged`. |
| Missed change | `construction_change` | not flagged | **4** | `VAL-01` is a reference construction change but was not flagged; `VAL-03`, `VAL-06` and `VAL-10` are the other misses. |
| Correctly unchanged | `unchanged` | not flagged | **10** | `VAL-11` to `VAL-20` are unchanged and unflagged; `VAL-12` is one example. |
| Uncertain case | `uncertain` | any | **6** | `VAL-21` is flagged but the reference label is uncertain, so it is not counted as a true or false positive; `VAL-22` to `VAL-26` are the remaining uncertain cases. |
| **Total** | | | **26** | Mutually exclusive categories sum to 26. |

These counts describe this 26-point sample only. They are not an area-wide accuracy estimate and must not be read as precision or recall for the full pilot.

### Tuning and validation independence

- **Tuned only on the 8 development points.** No detection threshold, minimum mapping unit or score weight was selected using the 26 validation points. The development check is run separately with `node dist/server/cli.js development <dataset path>`.
- The validation labels are **image-based reference labels, not independent field truth**. They are derived from Sentinel-2 observations and SCL masking and are not marked as field-verified. The check therefore measures agreement with those labels, not confirmed ground conditions.
- The 26 points are a small stratified sample. They cannot support area-wide accuracy statistics, and the unchanged controls do not represent every false-positive mode (for example, harvested fields).
- Small roofs, field preparation, mixed 10 m pixels, shallow water and recently graded ground can all produce ambiguous spectral signals. The detector is deliberately tuned to avoid flooding the queue with dry-field changes, which is why some real changes are missed.
- Training and validation are separated, but independence is limited by the shared sensor, season and reference method. A field-verified sample would be needed for stronger claims.

### Known limitations

- Similar spectral changes can be caused by tillage, harvest, grading, paving, demolition or other surface conditions. The exported status remains `requires_review`.
- Site interpretation, permitting and ownership are determined outside this workflow. LandWatch does not identify people or owners.
- Roads and building footprints from OpenStreetMap are context layers only. They are not treated as evidence that a change is permitted or unpermitted.
- Large 8-connected change zones can form one site of several hundred hectares. The review queue ranks the site; it does not split it into inspection parcels.
- Online Map results depend on scene availability, cloud cover and at least 60% jointly usable land. Dates should be kept in the same season for easier interpretation.

## AI transparency and team contribution

### AI-assisted components

AI coding assistants, including Claude and Claude Code, were used during development. Their contribution was limited to implementation and documentation support; the team made the analytical and product decisions.

| Area | What AI helped with | How the team verified it |
|---|---|---|
| Browser analysis pipeline | Scaffolding and refactoring the TypeScript worker that reads GeoTIFF and GeoPackage files, applies SCL and reflectance checks, builds the change mask, groups pixels with 8-connectivity, polygonizes the result and clips it to the pilot boundary. | Researcher reviewed the physical meaning of each gate; Developer ran the pipeline; Tester compared the site count, total area and 26-point categories with `outputs/`. |
| Web interface | React/TypeScript components for **Map**, **Review Queue**, **Validation**, **Export** and **Online Map**; layout, CSS, icons, EN/RU/UZ strings and accessibility labels. | Designer reviewed the visual system; the team clicked through ZIP/folder loading, Before/Compare/After, the queue, validation and export in browser and desktop builds. |
| Local server and desktop shell | Express routes, Prisma/SQLite scan history, Electron file dialogs and packaging/build scripts. | Team ran `npm ci`, `npm run build`, `npm run dev:web`, the desktop build and an export; checked that selected files stay on the device. |
| Documentation | Drafting and editing README sections, tables, metric summaries and wording. | Team checked every number against `outputs/*.csv`, every date and file name, and all external links. |
| Detection parameters | Implementing the gates and support rules in TypeScript. | Thresholds were tuned only on the 8 development points; AI did not select thresholds from the 26 held-out validation points. |

**What AI did not do:** it did not perform field verification, did not create the reference labels, did not decide permitting status, and did not replace the team's review of the method, outputs or submission.

### Team's own contribution

The team's engineering and analytical decisions include: selecting Challenge 2 and the New Tashkent pilot; defining the review-queue workflow and the 1,000 m² minimum mapping unit; reviewing the detector's physical criteria and the 8-development-point tuning split; interpreting the 26-point validation and its limitations; designing the map, queue, validation and export interface; checking the export schema and reproduction; and preparing the pitch, demo and submission. Per-member responsibilities are listed in [Team & Roles](#team--roles).

### Interpretation rule

An asset or site inside a mapped change footprint is **potentially changed** only. Satellite imagery does not establish confirmed construction, permitting status, ownership or the presence of people. Field verification is required before any operational decision.

Contains modified Copernicus Sentinel data (2023, 2025), processed via Microsoft Planetary Computer. Map context © OpenStreetMap contributors, ODbL. [OpenStreetMap attribution and license](https://www.openstreetmap.org/copyright)

Surrounding imagery and the September scene come from [Element 84 Earth Search](https://github.com/Element84/earth-search/blob/main/docs/collections/sentinel-2-l2a.md). Land cover © [ESA WorldCover project 2021](https://esa-worldcover.org/en/data-access) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Supplemental footprints come from [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) under [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/).
