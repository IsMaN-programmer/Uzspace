# LandWatch — New Tashkent

LandWatch is an offline desktop application for reviewing construction-related surface changes in the New Tashkent pilot. It runs on Windows, macOS, and Linux. Electron hosts React, TypeScript, and Vite. A local Express server passes the compute work to a Node.js worker, and Prisma stores recent runs in SQLite.

## Download

Prebuilt installers are attached to [GitHub Releases](https://github.com/AsilbekKha/Uzspaceports/releases/latest):

| Platform | File |
|---|---|
| Windows x64 | `LandWatch-Setup-<version>-x64.exe` |
| macOS Intel or Apple silicon | `LandWatch-<version>-mac-<arch>.dmg` (or `.zip`) |
| Linux x64 | `LandWatch-<version>-linux-x86_64.AppImage` |

The builds are not notarized or signed with a Developer ID. On macOS, right-click the app and choose **Open** the first time, or run `xattr -dr com.apple.quarantine /Applications/LandWatch.app`. On Linux, the AppImage needs FUSE 2 (`libfuse2` on Debian/Ubuntu); if FUSE is unavailable, run it with `--appimage-extract-and-run`.

## Run on Windows

Open `LandWatch-Setup-<version>-x64.exe` and follow the installer. Launch **LandWatch** from the Start menu or desktop shortcut. The installer includes Electron, the official paired scenes, and the supporting files.

## Run on macOS

Open the `.dmg`, drag **LandWatch** to Applications, and launch it. The app bundle includes Electron, the official paired scenes, and the supporting files. Stored runs live in `~/Library/Application Support/LandWatch`.

## Run on Linux

Download the AppImage, make it executable, and run it:

```bash
chmod +x LandWatch-<version>-linux-x86_64.AppImage
./LandWatch-<version>-linux-x86_64.AppImage
```

The AppImage includes Electron, the official paired scenes, and the supporting files. Stored runs live in `~/.config/LandWatch`. It needs FUSE 2 (`libfuse2` on Debian/Ubuntu); if FUSE is unavailable, use `--appimage-extract-and-run`.

On **Map**, drag the comparison divider to inspect the same ground in 2023 and 2025. Use the wheel or the zoom buttons to get closer, then drag the map to reach the edges of the pilot. **Run analysis** marks areas with changes worth checking. When the toolbar says **Analysis complete**, use **Review Queue** to pick a site and **Locate on map** to inspect it. **Validation** shows what happened at the 26 reference points. **Export all** creates a dated folder at the selected destination. Stored runs live in the local LandWatch user profile.

The original Sentinel-2 images and the matching `_scl.tif` scene classification layers are in [data/new-tashkent/02_sentinel2](data/new-tashkent/02_sentinel2). The images are `s2_20230817_10m_6band.tif` and `s2_20250816_10m_6band.tif`. See the [original data pack README](data/new-tashkent/README.md) for the file inventory, provenance, and licensing. To load another copy in LandWatch, choose **Data → Select data folder** and select the unpacked folder containing both `01_aoi` and `02_sentinel2`.

## Develop and package

Use Node.js 24 or later on Windows, macOS, or Linux. LandWatch reads the included `data/new-tashkent` pack when run from source. Set `LANDWATCH_DATA_DIR` to the path of another unpacked copy to override this location.

```bash
npm ci
npm run build
npm start
```

Each packaging command generates previews, includes the data pack, and writes installers to `release/`. Build on the target operating system; macOS packages require macOS.

```bash
npm run package:win     # NSIS installer (x64)
npm run package:mac     # DMG and ZIP (x64 and arm64)
npm run package:linux   # AppImage (x64)
```

Prisma is generated with engine binaries for Windows, macOS (Intel and Apple silicon), and Linux x64 so that the macOS packaging command can build both architectures on one machine. macOS builds are ad-hoc signed but not notarized, and Windows builds are unsigned; set `CSC_LINK` and `CSC_KEY_PASSWORD` (and the Apple notarization variables) in CI if you need trusted builds.

## Releases

The [release workflow](.github/workflows/release.yml) builds Windows, macOS, and Linux artifacts on every `v*` tag and publishes them to a GitHub release. Bump `version` in `package.json` first, then tag the same version:

```bash
git tag v0.0.1
git push origin v0.0.1
```

You can also run the workflow manually from the Actions tab to test packaging; manual runs upload artifacts but do not publish a release.

To generate the submission exports independently, use a new output directory:

```bash
npm run analyze -- analyze data/new-tashkent outputs
```

The export contains `summary_metrics.csv`, `validation_results.csv`, `review_queue.geojson` (WGS 84), and `candidate_sites.gpkg` (EPSG:32642). Both spatial exports share the same site IDs and include every candidate passing the filter.

## Method and validation

- New Tashkent pilot boundary from `01_aoi/pilot_boundary.gpkg`, with Sentinel-2B L2A dated 17 August 2023 and 16 August 2025.
- Matching 10 m grids in EPSG:32642. Both SCL masks must label pixels as vegetation, non-vegetated, or unclassified. Missing values are excluded. Brightness is the mean of blue, green, red and SWIR1 reflectance from the supplied DN scale.
- Two transparent gates look for vegetation loss plus brightening, or bright exposed surfaces with substantial changes in NDBI. The fixed thresholds and neighbourhood support were chosen using the eight development points. Adjacent pixels are grouped in eight directions, polygonized, clipped to the pilot boundary, and filtered at 1,000 m².
- Priority combines the strength of the spectral evidence and a bounded area term. The review reason and mean spectral changes accompany each site. OSM roads and buildings are contextual map layers.
- All 26 diagnostic points are checked after filtering. A reference is flagged in a polygon or within 10 m of its boundary. The five category counts are agreement with image-based reference labels for the checked sample.
- Similar spectral changes can be caused by tillage, harvest, grading, or other surface conditions. The exported status is `requires_review`. Site interpretation and permitting are determined outside this workflow.

Contains modified Copernicus Sentinel data (2023, 2025), processed via Microsoft Planetary Computer. Map context © OpenStreetMap contributors, ODbL. [OpenStreetMap attribution and license](https://www.openstreetmap.org/copyright)
