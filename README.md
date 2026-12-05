# LandWatch — New Tashkent

LandWatch is an offline Windows application for reviewing construction-related surface changes in the New Tashkent pilot. Electron hosts React, TypeScript, and Vite. A local Express server passes the compute work to a Node.js worker, and Prisma stores recent runs in SQLite.

## Run on Windows

Download `LandWatch-Setup-1.0.2-x64.exe` from this repository's [Releases](../../releases) page and follow the installer. Launch **LandWatch** from the Start menu or desktop shortcut. The installer includes Electron, the official paired scenes, and the supporting files.

On **Map**, drag the comparison divider to inspect the same ground in 2023 and 2025. Use the wheel or the zoom buttons to get closer, then drag the map to reach the edges of the pilot. **Run analysis** marks areas with changes worth checking. When the toolbar says **Analysis complete**, use **Review Queue** to pick a site and **Locate on map** to inspect it. **Validation** shows what happened at the 26 reference points. **Export all** creates a dated folder at the selected destination. Stored runs live in the local LandWatch user profile.

## Get the data pack

The challenge data pack is not stored in this repository. Download `uzspace_ch2_new_tashkent_pack.zip` (~97 MB) from the Challenge 2 Local Data Pack folder: [Google Drive](PASTE_THE_OFFICIAL_LINK_HERE), also distributed via [hackathon.uzspace.uz](https://hackathon.uzspace.uz). Unzip it so that this path exists:

```
data/new-tashkent/01_aoi/pilot_boundary.gpkg
data/new-tashkent/02_sentinel2/s2_20230817_10m_6band.tif
```

(Unzipping to `data/new-tashkent/uzspace_ch2_new_tashkent_pack/...` also works.) `data/` is git-ignored. To use a copy stored elsewhere, set `LANDWATCH_DATA_DIR` to the unpacked folder, or choose **Data → Select data folder** in the app. Pack contents, provenance and licences are described in the pack's own `README.md`.

## Develop and package

Use Windows x64 with Node.js 24 or later. LandWatch reads the pack from `data/new-tashkent` (see above) when run from source. Set `LANDWATCH_DATA_DIR` to the path of another unpacked copy to override this location.

```powershell
npm ci
npm run build
npm start
```

The Windows packaging command generates previews and includes the data pack in the installer.

```powershell
npm run package:win -- --config.electronDist=node_modules/electron/dist
```

To regenerate the submission files in `outputs/` (runs on Windows, macOS and Linux with Node.js 22.13+; the folder is replaced on each run):

```bash
npm ci
npm run build
npm run outputs
```

The export contains `summary_metrics.csv`, `validation_results.csv`, `review_queue.geojson` (WGS 84), and `candidate_sites.gpkg` (EPSG:32642). Both spatial exports share the same site IDs and include every candidate passing the filter.

## Method and validation

- New Tashkent pilot boundary from `01_aoi/pilot_boundary.gpkg`, with Sentinel-2B L2A dated 17 August 2023 and 16 August 2025.
- Matching 10 m grids in EPSG:32642. Both SCL masks must label pixels as vegetation, non-vegetated, or unclassified. Missing values are excluded. Brightness is the mean of blue, green, red and SWIR1 reflectance from the supplied DN scale.
- Three transparent gates look for vegetation loss plus brightening, bright exposed surfaces with substantial changes in NDBI, or a weaker combination supported by strong neighbours. The fixed thresholds and neighbourhood support were chosen using the eight development points. Adjacent pixels are grouped in eight directions, polygonized, clipped to the pilot boundary, and filtered at 1,000 m². Sites whose mean 2025 NDVI is below 0 are open water (ponds, canals) and are dropped.
- Optional 2025 re-greening test (`layers/s2_maxndvi_2025_aprjul.tif`, built by `scripts/fetch_seasonal_ndvi.py` from clear Sentinel-2 L2A scenes of 1 April to 31 July 2025): pixels that reached NDVI >= 0.60 earlier in the 2025 season are treated as seasonal harvest or ploughing rather than construction, and the share of a site that was green (NDVI >= 0.50) lowers its priority while change that stayed bare all season raises it. With the optional 2026 follow-up layer, only sites green in both spring 2025 and spring 2026 (an ongoing crop cycle) are ranked lower, because fields cleared for construction during 2025 were also green that spring. See `layers/README.md`.
- A per-pixel structure attribute (visible-band brightening >= 0.025, 2025 bare-soil index < 0.08, 2025 NDVI <= 0.55) is recorded for ranking only; it never adds pixels to the detection mask.
- Priority combines a structure-evidence share, a log-scaled area term, mean visible-band brightening, and proximity to the nearest trunk/primary/secondary road, minus a penalty for field-sized vegetation-to-bare-soil changes with no structure evidence (likely harvest or ploughing). The review reason and mean spectral changes accompany each site. OSM roads inform both the priority score and the contextual map layer; OSM buildings remain a contextual map layer only.
- All 26 diagnostic points are checked after filtering. A reference is flagged in a polygon or within 10 m of its boundary. The five category counts are agreement with image-based reference labels for the checked sample.
- Similar spectral changes can be caused by tillage, harvest, grading, or other surface conditions. The exported status is `requires_review`. Site interpretation and permitting are determined outside this workflow.

Contains modified Copernicus Sentinel data (2023, 2025), processed via Microsoft Planetary Computer. Map context © OpenStreetMap contributors, ODbL. [OpenStreetMap attribution and license](https://www.openstreetmap.org/copyright)
