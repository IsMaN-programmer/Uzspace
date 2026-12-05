"""Geometry checks on outputs/candidate_sites.gpkg: every polygon valid (OGC) and every queue point
strictly inside its polygon. Needs shapely and pyproj (pip install shapely pyproj)."""
import csv, sqlite3, sys
import shapely
from pyproj import Transformer

OUT = sys.argv[1] if len(sys.argv) > 1 else "outputs"
db = sqlite3.connect(f"file:{OUT}/candidate_sites.gpkg?mode=ro", uri=True)
table, column = db.execute("SELECT table_name, column_name FROM gpkg_geometry_columns").fetchone()
shapes = {}
for site_id, blob in db.execute(f'SELECT site_id, "{column}" FROM "{table}"'):
    envelope = [0, 32, 48, 48, 64][(blob[3] >> 1) & 7]
    shapes[site_id] = shapely.from_wkb(bytes(blob[8 + envelope:]))
invalid = [s for s, g in shapes.items() if not g.is_valid]
to_utm = Transformer.from_crs(4326, 32642, always_xy=True)
outside = []
with open(f"{OUT}/review_queue.csv", newline="", encoding="utf8") as f:
    for row in csv.DictReader(f):
        point = shapely.Point(*to_utm.transform(float(row["lon"]), float(row["lat"])))
        geom = shapes[row["site_id"]]
        if not geom.contains(point) or geom.boundary.distance(point) < 0.5:
            outside.append(row["site_id"])
print(f"{len(shapes)} polygons, {len(invalid)} invalid, {len(outside)} points not strictly inside")
if invalid or outside:
    print("invalid:", invalid[:10], "outside:", outside[:10]); sys.exit(1)
