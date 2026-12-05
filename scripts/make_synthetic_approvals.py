"""Generate SYNTHETIC construction-approval records for the workflow demonstration.

The challenge supplies no real approval records. The brief allows synthetic records for a
workflow demonstration only, labelled SYNTHETIC in the data, the UI and the video. These records
are NOT real, carry no names, owners or cadastral identifiers, and must never be presented as
evidence about any site. A match or a missing match never changes status = requires_review.

Output: layers/approvals_SYNTHETIC.gpkg (EPSG:32642), one polygon per record.

How the records are made (fixed seed, so the file is reproducible):
  - 120 "demo" records are drawn around a random sample of candidate sites (half from the top
    500 of the queue, half from the rest), some covering the site and some only part of it, so
    that the demo shows every match state.
  - 180 "background" records are placed at random next to OSM residential/tertiary/unclassified
    roads, independent of the detection; most of them overlap no candidate site (approved areas
    with no detected change).
  - Issue dates are random; about 15% are issued after 16 Aug 2025 (after the observation
    period), so the "issued after the period" state appears too.
The validation and development points are not used.

Usage (from the repository root, after npm run outputs):
  python scripts/make_synthetic_approvals.py data/new-tashkent outputs/candidate_sites.gpkg
"""
import sys
from datetime import date, timedelta

import geopandas as gpd
import numpy as np
from shapely import affinity
from shapely.geometry import box

SEED = 2026
OUT = "layers/approvals_SYNTHETIC.gpkg"
USES = ["residential", "commercial", "public facility", "industrial", "mixed use"]


def random_issue(rng):
    if rng.random() < 0.15:  # issued after the observation period
        start, days = date(2025, 9, 1), 420
    else:
        start, days = date(2022, 3, 1), (date(2025, 6, 30) - date(2022, 3, 1)).days
    issued = start + timedelta(days=int(rng.integers(0, days)))
    return issued, issued + timedelta(days=int(rng.integers(730, 1096)))


def main(pack, sites_file):
    rng = np.random.default_rng(SEED)
    boundary = gpd.read_file(f"{pack}/01_aoi/pilot_boundary.gpkg").to_crs(32642).union_all()
    sites = gpd.read_file(sites_file).to_crs(32642)
    sites = sites[sites.area_m2 >= 2000].sort_values("priority_rank")
    top, rest = sites[sites.priority_rank <= 500], sites[sites.priority_rank > 500]
    sample = gpd.pd.concat([top.sample(60, random_state=SEED), rest.sample(60, random_state=SEED)])
    shapes, kinds = [], []
    for _, site in sample.iterrows():
        footprint = site.geometry.minimum_rotated_rectangle
        if rng.random() < 0.5:   # covers the site
            shapes.append(affinity.scale(footprint, 1.1 + 0.3 * rng.random(), 1.1 + 0.3 * rng.random()))
            kinds.append("demo_cover")
        else:                    # covers part of the site
            x0, y0, x1, y1 = footprint.bounds
            dx, dy = (x1 - x0) * rng.uniform(0.3, 0.6), (y1 - y0) * rng.uniform(0.3, 0.6)
            shapes.append(affinity.translate(footprint, dx * rng.choice([-1, 1]), dy * rng.choice([-1, 1])))
            kinds.append("demo_partial")
    roads = gpd.read_file(f"{pack}/03_context/osm_roads.gpkg").to_crs(32642)
    roads = roads[roads.highway.isin(["residential", "tertiary", "unclassified"])]
    roads = roads[roads.within(boundary)].reset_index(drop=True)
    while len(shapes) < 300:
        line = roads.geometry.iloc[int(rng.integers(len(roads)))]
        t = rng.random()
        p, q = line.interpolate(t, normalized=True), line.interpolate(min(1.0, t + 0.01), normalized=True)
        angle = np.degrees(np.arctan2(q.y - p.y, q.x - p.x)) if p.distance(q) > 0 else 0.0
        w, h = rng.uniform(30, 150), rng.uniform(25, 110)
        offset = rng.uniform(20, 60) * rng.choice([-1, 1])
        normal = np.radians(angle + 90)
        cx, cy = p.x + offset * np.cos(normal), p.y + offset * np.sin(normal)
        rect = affinity.rotate(box(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), angle, origin=(cx, cy))
        if rect.within(boundary):
            shapes.append(rect)
            kinds.append("background")
    order = rng.permutation(len(shapes))
    records = []
    for n, i in enumerate(order, start=1):
        issued, valid_until = random_issue(rng)
        records.append({
            "record_id": f"SYN-{n:04d}",
            "data_label": "SYNTHETIC",
            "record_type": "SYNTHETIC construction approval (demo data, not a real record)",
            "approved_use": USES[int(rng.integers(len(USES)))],
            "issued": issued.isoformat(),
            "valid_until": valid_until.isoformat(),
            "generator": kinds[i],
            "geometry": shapes[i].intersection(boundary),
        })
    gpd.GeoDataFrame(records, crs=32642).to_file(OUT, layer="approvals_SYNTHETIC", driver="GPKG")
    print(f"wrote {OUT}: {len(records)} SYNTHETIC records")


if __name__ == "__main__":
    main(*(sys.argv[1:3] if len(sys.argv) >= 3 else ("data/new-tashkent", "outputs/candidate_sites.gpkg")))
