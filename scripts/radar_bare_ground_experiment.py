"""Tested and rejected: radar-led detection of new buildings on ground that was already bare.

Motivation: the detector under-detects structures built on ground that was already bare in 2023
(little NDVI loss, little brightening). A new wall or roof should raise Sentinel-1 VV (double
bounce) while the surface gets brighter or less soil-like; ploughing darkens soil and grading
lowers VV, so the combination should separate buildings from field work.

Decision rule, fixed before any validation result was looked at:
  adopt a variant only if all 8 development points stay correct AND at least 70% of 30 randomly
  drawn new patches look like construction in a blind visual check (before/after true colour).
Both variants failed the visual check, so detection is unchanged. The 26-point counts each
variant would have produced are printed for transparency only, after the decision.

Variants (pixels outside the shipped sites; 8-connected patches of at least 10 pixels):
  A: VV change >= +3 dB, visible reflectance change >= +0.02, NDVI 2025 <= 0.35
  B: bare in 2023 (NDVI <= 0.25, BSI >= 0.05), BSI fell by >= 0.03, VV change >= +3 dB, NDVI 2025 <= 0.30

Run: python3 scripts/radar_bare_ground_experiment.py --pack data/new-tashkent --out docs/radar_experiment.csv
"""
import argparse
import csv
import os
import sys

import numpy as np
import rasterio
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sensitivity import BASE, Detector, find_pack, points, ratio  # noqa: E402

# Blind visual labels for the 30 sampled patches of each variant, in sample order
# (y = looks like construction, u = unclear at 10 m, n = not construction).
LABELS = {
    "A": "uyuyyuyunn" "yynnuunnnu" "unnuynnuny",
    "B": "yuyyyuynyu" "yuunynunyn" "yynnnnnnyy",
}
SEEDS = {"A": 7, "B": 11}


def bsi(x):
    return ((x[4] + x[2]) - (x[3] + x[0])) / ((x[4] + x[2]) + (x[3] + x[0]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="data/new-tashkent")
    ap.add_argument("--layers", default="layers")
    ap.add_argument("--out", default="docs/radar_experiment.csv")
    args = ap.parse_args()
    pack = find_pack(args.pack)
    det = Detector(pack)
    sites, n, area = det.run(BASE)
    s2 = os.path.join(pack, "02_sentinel2")
    a = rasterio.open(os.path.join(s2, "s2_20230817_10m_6band.tif")).read().astype(np.float64) / 1e4
    b = rasterio.open(os.path.join(s2, "s2_20250816_10m_6band.tif")).read().astype(np.float64) / 1e4
    r = rasterio.open(os.path.join(args.layers, "s1_change_2023_2025.tif")).read().astype(np.float64)
    vv = np.where(r[2] > 0, r[0] / 100, np.nan)
    dvis = b[:3].mean(0) - a[:3].mean(0)
    ndvi_a, ba, bb = ratio(a[3], a[2]), bsi(a), bsi(b)
    with np.errstate(invalid="ignore"):
        variants = {
            "A": det.valid & (vv >= 3) & (dvis >= 0.02) & (det.veg <= 0.35),
            "B": det.valid & (ndvi_a <= 0.25) & (ba >= 0.05) & (bb - ba <= -0.03) & (vv >= 3) & (det.veg <= 0.3),
        }
    dev = points(os.path.join(pack, "04_validation", "dev_examples.gpkg"), "dev_examples", "label")
    val = points(os.path.join(pack, "04_validation", "validation_points.gpkg"), "validation_points", "suggested_label")

    def evaluate(mask):
        lab, k = ndi.label(mask, structure=np.ones((3, 3)))
        idx = np.arange(1, k + 1)
        size = ndi.sum(np.ones_like(lab), lab, idx)
        keep = (size >= 10) & (ndi.mean(det.veg, lab, idx) >= 0)
        kept = np.zeros(k + 1, bool); kept[1:] = keep
        s = kept[lab]
        dev_ok = all(det.flagged(s, x, y) == (lab_ == "construction_change") for _, lab_, x, y in dev if lab_ != "uncertain")
        cats = [0] * 5
        for _, lab_, x, y in val:
            f = det.flagged(s, x, y)
            cats[4 if lab_ == "uncertain" else (0 if f else 2) if lab_ == "construction_change" else (1 if f else 3)] += 1
        return int(keep.sum()), float(size[keep].sum() * 100), dev_ok, cats

    rows = []
    for name, cand in variants.items():
        cand = cand & ~sites
        lab, k = ndi.label(cand, structure=np.ones((3, 3)))
        size = ndi.sum(np.ones_like(lab), lab, np.arange(1, k + 1))
        patches = np.where(size >= 10)[0] + 1
        sample = np.random.default_rng(SEEDS[name]).choice(patches, 30, replace=False)
        labels = LABELS[name]
        for i, pid in enumerate(sample):
            rr, cc = np.where(lab == pid)
            x, y = det.transform * (cc.mean() + 0.5, rr.mean() + 0.5)
            rows.append([name, i + 1, round(x, 1), round(y, 1), int(size[pid - 1]),
                         round(float(np.nanmedian(vv[lab == pid])), 2), {"y": "construction", "u": "unclear", "n": "not_construction"}[labels[i]]])
        yes, unclear = labels.count("y"), labels.count("u")
        sites_n, area_m2, dev_ok, cats = evaluate(sites | variants[name])
        print(f"Variant {name}: {len(patches)} new patches; blind check {yes}/30 construction, {unclear} unclear "
              f"({yes / 30:.0%} < 70%: rejected). If adopted: {sites_n} sites, {area_m2 / 1e4:.0f} ha, dev pass {dev_ok}, "
              f"26 points S/FP/M/U/Unc {'/'.join(map(str, cats))} (diagnostic only)")
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["variant", "sample", "x_epsg32642", "y_epsg32642", "pixels", "s1_vv_change_db", "visual_label"])
        w.writerows(rows)
    print(f"Wrote {args.out}")


if __name__ == "__main__":
    main()
