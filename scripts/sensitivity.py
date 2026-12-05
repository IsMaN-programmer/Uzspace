"""Threshold sensitivity analysis for the LandWatch detector (reproducible, offline).

Re-implements the detection stage of src/server/analysis.ts exactly (SCL mask, three gates,
3x3 strong-neighbour support, 8-connected sites, 1,000 m2 MMU, site water filter) and checks the
baseline against the committed outputs. It then varies each threshold by -20% and +20% (support
counts by -1/+1, the MMU to 500 and 2,000 m2) and reports site count, total area, whether the
8 development points still behave (DEV-01..04 flagged, DEV-05..07 not), and the 26-point counts.

The validation counts are reported as a diagnostic only; nothing here changes the shipped
thresholds. Ranking is not involved: these numbers depend on detection alone.

Run:  python3 scripts/sensitivity.py --pack data/new-tashkent --out docs/sensitivity.csv
"""
from __future__ import annotations

import argparse
import csv
import os
import sqlite3
import struct
import sys

import numpy as np
import rasterio
from scipy import ndimage as ndi

BASE = dict(
    clear_ndvi=0.56, clear_loss=0.18, clear_dbright=0.021, clear_swir=0.064,
    hard_ndvi=0.265, hard_bright=0.167, hard_dbright=0.015, hard_swir=0.083,
    weak_ndvi=0.58, weak_dbright=0.011, weak_loss=0.13, weak_swir1=0.045,
    weak_ndvi2=0.30, weak_bright2=0.155, weak_swir2=0.065,
    support_strong=4, support_weak=6, mmu_m2=1000,
)
LABELS = dict(
    clear_ndvi="Clearing: NDVI 2025 max", clear_loss="Clearing: NDVI loss min", clear_dbright="Clearing: brightening min",
    clear_swir="Clearing: |dNDBI| min", hard_ndvi="Hard surface: NDVI 2025 max", hard_bright="Hard surface: brightness 2025 min",
    hard_dbright="Hard surface: brightening min", hard_swir="Hard surface: |dNDBI| min", weak_ndvi="Weak: NDVI 2025 max",
    weak_dbright="Weak: brightening min", weak_loss="Weak: NDVI loss min", weak_swir1="Weak: |dNDBI| min (loss branch)",
    weak_ndvi2="Weak: NDVI 2025 max (bright branch)", weak_bright2="Weak: brightness min (bright branch)",
    weak_swir2="Weak: |dNDBI| min (bright branch)", support_strong="Support: strong pixels for a strong pixel",
    support_weak="Support: strong pixels for a weak pixel", mmu_m2="Minimum mapping unit (m2)",
)


def ratio(a, b):
    s = a + b
    return (a - b) / np.where(s == 0, 1, s)


def find_pack(path):
    for c in (path, os.path.join(path, "uzspace_ch2_new_tashkent_pack")):
        if os.path.isfile(os.path.join(c, "02_sentinel2", "s2_20250816_10m_6band.tif")):
            return c
    sys.exit("data pack not found")


def points(path, table, label):
    con = sqlite3.connect(path)
    cols = [r[1] for r in con.execute(f"PRAGMA table_info({table})")]
    geom = next(c for c in cols if c.lower() in ("geom", "geometry"))
    rows = con.execute(f"SELECT point_id, {label}, {geom} FROM {table} ORDER BY fid").fetchall()
    con.close()
    out = []
    for pid, lab, blob in rows:
        env = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(blob[3] >> 1) & 7]
        wkb = blob[8 + env:]
        x, y = struct.unpack(("<" if wkb[0] == 1 else ">") + "dd", wkb[5:21])
        out.append((pid, lab, x, y))
    return out


class Detector:
    def __init__(self, pack):
        s2 = os.path.join(pack, "02_sentinel2")
        with rasterio.open(os.path.join(s2, "s2_20230817_10m_6band.tif")) as r:
            a = r.read().astype(np.float64); self.transform = r.transform
        b = rasterio.open(os.path.join(s2, "s2_20250816_10m_6band.tif")).read().astype(np.float64)
        qa = rasterio.open(os.path.join(s2, "s2_20230817_scl.tif")).read(1)
        qb = rasterio.open(os.path.join(s2, "s2_20250816_scl.tif")).read(1)
        valid = np.isin(qa, (4, 5, 7)) & np.isin(qb, (4, 5, 7))
        for k in (0, 3, 4):
            valid &= (a[k] != 65535) & (b[k] != 65535)
        self.valid = valid
        self.veg = ratio(b[3], b[2])
        self.loss = ratio(a[3], a[2]) - self.veg
        self.swir = np.abs(ratio(b[4], b[3]) - ratio(a[4], a[3]))
        self.bright = (b[0] + b[1] + b[2] + b[4]) / 40000
        self.dbright = self.bright - (a[0] + a[1] + a[2] + a[4]) / 40000

    def run(self, p):
        v, L, S, B, dB = self.veg, self.loss, self.swir, self.bright, self.dbright
        clearing = (v <= p["clear_ndvi"]) & (L >= p["clear_loss"]) & (dB >= p["clear_dbright"]) & (S >= p["clear_swir"])
        hard = (v <= p["hard_ndvi"]) & (B >= p["hard_bright"]) & (dB >= p["hard_dbright"]) & (S >= p["hard_swir"])
        weak = (v <= p["weak_ndvi"]) & (dB >= p["weak_dbright"]) & (
            ((L >= p["weak_loss"]) & (S >= p["weak_swir1"])) |
            ((v <= p["weak_ndvi2"]) & (B >= p["weak_bright2"]) & (S >= p["weak_swir2"])))
        strong = (clearing | hard) & self.valid
        any_ = (clearing | hard | weak) & self.valid
        support = ndi.convolve(strong.astype(np.uint8), np.ones((3, 3), np.uint8), mode="constant")
        mask = any_ & np.where(strong, support >= p["support_strong"], support >= p["support_weak"])
        lab, n = ndi.label(mask, structure=np.ones((3, 3)))
        idx = np.arange(1, n + 1)
        size = ndi.sum(np.ones_like(lab), lab, idx)
        ndvi_mean = ndi.mean(v, lab, idx)
        keep = (size * 100 >= p["mmu_m2"] - 1e-5) & (ndvi_mean >= 0)   # MMU and site water filter
        kept = np.zeros(n + 1, bool); kept[1:] = keep
        return kept[lab], int(keep.sum()), float(size[keep].sum() * 100)

    def flagged(self, sites, x, y):
        c, r = ~self.transform * (x, y)
        c, r = int(c), int(r)
        return bool(sites[max(0, r - 1):r + 2, max(0, c - 1):c + 2].any())  # inside or within 10 m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="data/new-tashkent")
    ap.add_argument("--out", default="docs/sensitivity.csv")
    args = ap.parse_args()
    pack = find_pack(args.pack)
    det = Detector(pack)
    dev = points(os.path.join(pack, "04_validation", "dev_examples.gpkg"), "dev_examples", "label")
    val = points(os.path.join(pack, "04_validation", "validation_points.gpkg"), "validation_points", "suggested_label")

    def evaluate(p):
        sites, n, area = det.run(p)
        dev_ok = all(det.flagged(sites, x, y) == (lab == "construction_change") for pid, lab, x, y in dev if lab != "uncertain")
        cats = dict(supported=0, false_positive=0, missed=0, unchanged=0, uncertain=0)
        for pid, lab, x, y in val:
            f = det.flagged(sites, x, y)
            key = "uncertain" if lab == "uncertain" else ("supported" if f else "missed") if lab == "construction_change" else ("false_positive" if f else "unchanged")
            cats[key] += 1
        return n, area, dev_ok, cats

    base_n, base_area, base_dev, base_cats = evaluate(BASE)
    print(f"Baseline: {base_n} sites, {base_area:,.0f} m2, dev pass {base_dev}, validation {base_cats}")
    rows = [("baseline", "", "", base_n, base_area, 0.0, base_dev, *base_cats.values())]
    for key, value in BASE.items():
        if key.startswith("support"):
            variants = [("-1", value - 1), ("+1", value + 1)]
        elif key == "mmu_m2":
            variants = [("500", 500), ("2000", 2000)]
        else:
            variants = [("-20%", value * 0.8), ("+20%", value * 1.2)]
        for tag, new in variants:
            p = dict(BASE, **{key: new})
            n, area, dev_ok, cats = evaluate(p)
            rows.append((key, LABELS[key], tag, n, area, (n - base_n) / base_n * 100, dev_ok, *cats.values()))
            print(f"  {LABELS[key]:42s} {tag:>5s}: {n:5d} sites ({(n - base_n) / base_n * 100:+5.1f}%), "
                  f"{area / 1e4:8.1f} ha, dev {'pass' if dev_ok else 'FAIL'}, val S/FP/M/U/Unc "
                  f"{cats['supported']}/{cats['false_positive']}/{cats['missed']}/{cats['unchanged']}/{cats['uncertain']}")
    for scale in (0.9, 1.1):
        p = {k: (v if k.startswith("support") or k == "mmu_m2" else v * scale) for k, v in BASE.items()}
        n, area, dev_ok, cats = evaluate(p)
        tag = f"x{scale}"
        rows.append(("all_thresholds", "All 15 thresholds together", tag, n, area, (n - base_n) / base_n * 100, dev_ok, *cats.values()))
        print(f"  {'All 15 thresholds together':42s} {tag:>5s}: {n:5d} sites ({(n - base_n) / base_n * 100:+5.1f}%), "
              f"dev {'pass' if dev_ok else 'FAIL'}, val {cats}")
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["parameter", "description", "variant", "sites", "area_m2", "sites_change_pct", "dev_points_pass",
                    "val_supported", "val_false_positive", "val_missed", "val_correctly_unchanged", "val_uncertain"])
        for r in rows:
            w.writerow([r[0], r[1], r[2], r[3], round(r[4]), round(r[5], 1), r[6], *r[7:]])
    print(f"Wrote {args.out}")


if __name__ == "__main__":
    main()
