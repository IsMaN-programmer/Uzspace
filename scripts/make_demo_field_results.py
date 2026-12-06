"""Make docs/field_results_DEMO.geojson: a filled copy of the field inspection form for the workflow demo.

These are DEMO records, not real site visits: nobody visited these sites. Every record has
data_label = DEMO and the app shows a "DEMO record" tag. They exist so the import step
(Review Queue > Import field results) can be shown end to end.

Usage: python3 scripts/make_demo_field_results.py   (after npm run outputs)
"""
import json

SRC, OUT = "outputs/field_pack/field_inspection.geojson", "docs/field_results_DEMO.geojson"
# (point_id suffix rank in the pack order, observed, gnss, osnma, accuracy, move_m)
PLAN = [
    (1, "construction_visible", "Galileo HAS", "yes", 0.12, 0),
    (2, "construction_visible", "Galileo HAS", "yes", 0.18, 0),
    (3, "earthworks_only", "Galileo OS", "unknown", 3.5, 0),
    (4, "construction_visible", "Galileo HAS", "yes", 0.15, 0),
    (5, "no_access", "Galileo OS", "no", 4.0, 0),
    (6, "construction_visible", "Galileo HAS", "yes", 0.21, 0),
    (8, "no_construction_visible", "Galileo HAS", "yes", 0.14, 0),
    (10, "construction_visible", "Galileo OS", "unknown", 2.8, 140),
]
pack = json.load(open(SRC))
sites = [f for f in pack["features"] if f["properties"]["kind"] == "site"]
features = []
for n, (rank, observed, gnss, osnma, acc, move) in enumerate(PLAN):
    f = next(s for s in sites if s["properties"]["priority_rank"] == rank)
    lon, lat = f["geometry"]["coordinates"]
    p = dict(f["properties"])
    p.update(visited_utc=f"2026-11-{18 + n // 3:02d}T{8 + n:02d}:{(n * 17) % 60:02d}:00Z", observed=observed, gnss_service=gnss,
             osnma_authenticated=osnma, horizontal_accuracy_m=acc, photo_refs=f"DEMO_{p['site_id']}_1.jpg",
             inspection_notes="DEMO record for the workflow demonstration, not a real visit.", data_label="DEMO")
    features.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon + move / 84000, lat]}, "properties": p})
# The rest of the pack stays unvisited, as in a real partially completed form.
visited = {f["properties"]["point_id"] for f in features}
features += [f for f in pack["features"] if f["properties"]["point_id"] not in visited]
json.dump({"type": "FeatureCollection", "name": "field_results_DEMO", "features": features}, open(OUT, "w"), indent=1)
print(f"wrote {OUT}: {len(PLAN)} DEMO visits, {len(features) - len(PLAN)} unvisited points")
