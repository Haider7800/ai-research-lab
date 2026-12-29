#!/usr/bin/env python3
"""Build Beat-the-AI rounds from measured KITTI outputs. Frames stay CC BY-NC-SA 3.0."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from depthdoubt.detect import TorchYoloDetector
from depthdoubt.kitti import list_frames, match_detection, parse_calib, parse_labels, split_ids
from depthdoubt.pipeline import DepthDoubtPipeline, NaivePipeline

# A few public demo frames. KITTI license is CC BY-NC-SA 3.0; see NOTICE.
WANTED = 8


def main() -> None:
    root = ROOT / "data" / "kitti"
    out_dir = ROOT / "public" / "demo"
    out_dir.mkdir(parents=True, exist_ok=True)
    ids = list_frames(root)
    calib_ids, eval_ids = split_ids(ids)
    ys = []
    for fid in calib_ids:
        for obj in parse_labels(root / "training" / "label_2" / f"{fid}.txt"):
            if obj.cls == "Car" and obj.occluded == 0 and obj.truncated < 0.15 and 5 < obj.z < 40:
                ys.append(obj.y)
    height_m = float(sorted(ys)[len(ys) // 2]) if ys else 1.65
    detector = TorchYoloDetector("yolov8n.pt", imgsz=640)
    band_scale = 1.0
    results_path = ROOT / "benchmark-results.json"
    if results_path.exists():
        band_scale = float(json.loads(results_path.read_text()).get("kitti", {}).get("band_scale_fit_on_calib_for_80pct", 1.0))
    rounds = []
    for fid in eval_ids:
        if len(rounds) >= WANTED:
            break
        image = cv2.imread(str(root / "training" / "image_2" / f"{fid}.png"))
        if image is None:
            continue
        h, w = image.shape[:2]
        labels = parse_labels(root / "training" / "label_2" / f"{fid}.txt")
        cars = [o for o in labels if o.cls == "Car" and o.occluded == 0 and o.truncated < 0.1 and 8 < o.z < 55]
        if not cars:
            continue
        cam = parse_calib(root / "training" / "calib" / f"{fid}.txt", (w, h), height_m)
        dets = detector.detect(image)
        smart = DepthDoubtPipeline(cam, band_scale=band_scale).run(image, dets)
        naive = NaivePipeline(cam).run(image, dets)
        target = min(cars, key=lambda o: abs(o.x) + 0.02 * o.z)
        match = None
        for veh in smart.vehicles:
            gt = match_detection(veh.detection, [target], iou_thr=0.4)
            if gt is not None and math.isfinite(veh.fused_m) and math.isfinite(veh.naive_m):
                match = veh
                break
        if match is None:
            continue
        jpg = f"{fid}.jpg"
        cv2.imwrite(str(out_dir / jpg), image, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
        d = match.detection
        rounds.append(
            {
                "id": fid,
                "image": f"./demo/{jpg}",
                "highlight": [d.x1, d.y1, d.x2, d.y2],
                "gtM": target.z,
                "naiveM": match.naive_m,
                "fusedM": match.fused_m,
                "band": [match.band_low_m, match.band_high_m],
                "doubt": match.doubt,
                "note": "Ground truth is the KITTI location z of this car, in metres. Image © KITTI, CC BY-NC-SA 3.0.",
            }
        )
    (out_dir / "rounds.json").write_text(json.dumps({"source": "KITTI", "rounds": rounds}, indent=2))
    print(f"wrote {len(rounds)} rounds")


if __name__ == "__main__":
    main()
