# LandWatch — New Tashkent

LandWatch is a browser application for reviewing satellite-observed construction changes in the New Tashkent pilot. A browser worker opens GeoTIFF and GeoPackage files, performs the analysis, and prepares the exports. The satellite ZIP and files selected for analysis stay on the user's device.

## Use the website

1. Open **Data → Open ZIP** and choose the organizer's `uzspace_ch2_new_tashkent_pack.zip`. If you already extracted it, choose **Select data folder** and select the folder containing `01_aoi` and `02_sentinel2`. [Challenge 2 Local Data Pack](https://drive.google.com/drive/folders/1KKhV4coDRQB4NyWbzpXTvN5AMxkt22zZ)
2. Drag the divider on **Map** to inspect the August 2023 and August 2025 imagery. Use **Run analysis** to mark candidates. Use **Review Queue** for site evidence and **Validation** to see the 26 reference points.
3. Select **Export → Export all** to download a ZIP containing the four competition outputs.

**Open GeoTIFF files** accepts your own two aligned Sentinel-2 L2A scenes and their two SCL masks on the same 10 m EPSG:32642 grid. Name each pair `s2_YYYYMMDD_10m_6band.tif` and `s2_YYYYMMDD_scl.tif` with the actual acquisition date. The scene order and labels come from the filenames. The official pack includes the pilot boundary, road and building layers, and reference points.

The dataset and generated local context are placed in `data/new-tashkent/` when working from source. Git ignores `data/` and the organizer's ZIP. The archive's own README lists the source files and their provenance.

## Online Map

Enter latitude followed by longitude, for example `41.2875, 69.4563`, to center the search on that point and create a selection around it. After a scan, **Before**, **Compare**, and **After** show the acquired scenes inside the selection. Drag the divider in **Compare** or focus it and use the arrow keys. **Layers** controls the outline, candidates, roads, and buildings. The street and building overlays use [OpenStreetMap vector tiles](https://www.openstreetmap.org/copyright) at detail zooms.

The annual EOX Sentinel-2 cloudless 2024 mosaic supports pan, zoom and area selection. Select a rectangle with sides between 100 m and 5 km, or use **Use map centre** for a 1.6 km square. Set the dates and click **Scan area**. The app searches Element 84 Earth Search within five days of each date for two observations covering the entire selection on the same Sentinel grid. It compares up to five nearest candidate pairs using the local SCL masks, requires at least 60% jointly usable land, then reads six spectral bands directly from cloud-optimized GeoTIFFs. Polygons, RGB thumbnails, actual acquisition dates, usable area fraction and a WGS 84 GeoJSON download appear in the inspector. The scanner uses the scene's UTM CRS. Scans in New Tashkent also use the local land-cover layer where it overlaps the selection. The September vegetation check applies to the official August scene pair. Keep dates in the same season for easier interpretation.

The map assistant can explain the detector and summarize the latest scan in the browser. Interface language (English, Russian, Uzbek Latin) and theme persist across launches. [Satellite mosaic license and attribution](https://s2maps.eu/) · [Earth Search catalog](https://earth-search.aws.element84.com/v1)

## Deploy to Vercel

Import [IsMaN-programmer/Uzspace](https://github.com/IsMaN-programmer/Uzspace) in Vercel and choose `main` as the production branch. `vercel.json` runs `npm run build:web` and publishes `dist/web`. The build uses the application code and needs no satellite data or environment variables.

To run the website locally with Node.js 24 or later:

```powershell
npm ci --ignore-scripts
npm run dev:web
```

`outputs/` contains the results from opening the original organizer ZIP in the website. For a separate local environment, the preparation scripts can also create supplementary land-cover and map layers under `data/new-tashkent/03_context/landwatch/`. Supplying these extra layers may change the resulting candidates.

The export contains `summary_metrics.csv`, `validation_results.csv`, `review_queue.geojson` (WGS 84), and `candidate_sites.gpkg` (EPSG:32642). Both spatial exports share the same site IDs and include every candidate passing the filter.

## Method and validation

- New Tashkent pilot boundary from `01_aoi/pilot_boundary.gpkg`, with Sentinel-2B L2A dated 17 August 2023 and 16 August 2025.
- Matching 10 m grids in EPSG:32642. Both SCL masks must label pixels as vegetation, non-vegetated, or unclassified. Missing values are excluded. Brightness is the mean of blue, green, red and SWIR1 reflectance from the supplied DN scale.
- Evidence includes vegetation loss with brightening, exposed ground with a strong NDBI shift, or a transition from exposed ground to a darker spectrally neutral surface with agreement between both SWIR bands. A dense core can grow by one pixel when adjacent pixels share the local spectral response. Rules use physical spectral criteria and the eight development examples. Held-out locations and their reference labels are read only after the final polygons are produced.
- The detector uses vegetation and bare-soil patterns to screen likely field changes. Prepared ESA WorldCover and September vegetation layers improve that screen when included in the local dataset. It traces the 10 m change mask, clips it to the pilot, and removes patches under 1,000 m².
- Priority combines spectral evidence, mapped cropland overlap, and area. Agricultural changes remain available as map context. Roads and undated building footprints provide separate contextual layers.
- All 26 diagnostic points are checked against the final polygons at a tolerance of 10 m. With the organizer's ZIP, the browser analysis returns 5,719 candidates covering 88,588,300 m². The sample contains six supported detections, four missed changes, ten correctly unchanged controls, zero false positives among those controls, and six uncertain cases. These counts measure agreement with image-based reference labels. Small roofs, field preparation and mixed 10 m pixels limit site interpretation.
- Similar spectral changes can be caused by tillage, harvest, grading, or other surface conditions. The exported status is `requires_review`. Site interpretation and permitting are determined outside this workflow.

Contains modified Copernicus Sentinel data (2023, 2025), processed via Microsoft Planetary Computer. Map context © OpenStreetMap contributors, ODbL. [OpenStreetMap attribution and license](https://www.openstreetmap.org/copyright)

Surrounding imagery and the September scene come from [Element 84 Earth Search](https://github.com/Element84/earth-search/blob/main/docs/collections/sentinel-2-l2a.md). Land cover © [ESA WorldCover project 2021](https://esa-worldcover.org/en/data-access) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Supplemental footprints come from [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) under [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/).
