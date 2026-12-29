#!/usr/bin/env python3
"""Render the showcase PNG from a real pipeline output on a hard frame."""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from depthdoubt.detect import TorchYoloDetector
from depthdoubt.kitti import match_detection, parse_calib, parse_labels
from depthdoubt.pipeline import DepthDoubtPipeline, NaivePipeline
from depthdoubt.stress import apply_pitch, warp_detection


def panel(image, vehicles, title, use_naive: bool):
    vis = image.copy()
    for veh in vehicles:
        d = veh.detection
        color = (40, 40, 230) if use_naive else ((0, 190, 255) if veh.low_confidence else (60, 200, 90))
        cv2.rectangle(vis, (int(d.x1), int(d.y1)), (int(d.x2), int(d.y2)), color, 2)
        if use_naive:
            text = f"{veh.naive_m:.1f}m"
        else:
            text = f"{veh.fused_m:.1f}m [{veh.band_low_m:.0f}-{veh.band_high_m:.0f}] d={veh.doubt:.2f}"
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        y_text = max(th + 4, int(d.y1) - 6)
        cv2.rectangle(vis, (int(d.x1), y_text - th - 4), (int(d.x1) + tw + 6, y_text + 3), (8, 10, 16), -1)
        cv2.putText(vis, text, (int(d.x1) + 3, y_text), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 2, cv2.LINE_AA)
    cv2.rectangle(vis, (0, 0), (vis.shape[1], 28), (12, 16, 24), -1)
    cv2.putText(vis, title, (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (240, 240, 240), 1, cv2.LINE_AA)
    return vis


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--frame", default="")
    p.add_argument("--out", default=str(ROOT / "depthdoubt-ai.png"))
    args = p.parse_args()
    root = ROOT / "data" / "kitti"
    fid = args.frame or "000010"
    image = cv2.imread(str(root / "training" / "image_2" / f"{fid}.png"))
    if image is None:
        raise SystemExit(f"missing KITTI frame {fid}")
    h, w = image.shape[:2]
    cam = parse_calib(root / "training" / "calib" / f"{fid}.txt", (w, h), 1.65)
    labels = parse_labels(root / "training" / "label_2" / f"{fid}.txt")
    detector = TorchYoloDetector("yolov8n.pt")
    delta = math.radians(3)
    pitched = apply_pitch(image, cam, delta)
    dets = [warp_detection(d, cam, delta) for d in detector.detect(image)]
    naive = NaivePipeline(cam).run(pitched, dets)
    band_scale = 1.0
    results_path = ROOT / "benchmark-results.json"
    if results_path.exists():
        import json
        band_scale = float(json.loads(results_path.read_text()).get("kitti", {}).get("band_scale_fit_on_calib_for_80pct", 1.0))
    smart = DepthDoubtPipeline(cam, band_scale=band_scale).run(pitched, dets)
    left = panel(pitched, naive.vehicles, "Naive: fixed pitch, flat ground", True)
    right = panel(pitched, smart.vehicles, f"DepthDoubt: doubt-aware  FCW {smart.fcw_state}", False)
    # GT strip
    gt_bits = []
    for obj in labels:
        if obj.cls == "Car" and obj.z < 60:
            gt_bits.append(f"{obj.z:.0f}m")
    canvas = np.zeros((h + 78, w * 2 + 12, 3), dtype=np.uint8)
    canvas[:] = (10, 14, 22)
    canvas[40 : 40 + h, 0:w] = left
    canvas[40 : 40 + h, w + 12 :] = right
    cv2.putText(canvas, "DepthDoubt AI  |  camera pitched +3 deg  |  research demo, not a driving aid", (12, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (94, 234, 212), 2, cv2.LINE_AA)
    cv2.putText(
        canvas,
        "KITTI GT car depths: " + ", ".join(gt_bits[:8]) + "   |   band = fused distance +/- doubt",
        (12, h + 64),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.5,
        (200, 210, 220),
        1,
        cv2.LINE_AA,
    )
    cv2.imwrite(args.out, canvas)
    print(args.out)


if __name__ == "__main__":
    main()
