#!/usr/bin/env python3
"""Run DepthDoubt on an image folder or a video. Camera-only."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from depthdoubt.detect import TorchYoloDetector
from depthdoubt.pipeline import DepthDoubtPipeline, NaivePipeline
from depthdoubt.types import CameraModel


def camera_from_args(args, width: int, height: int) -> CameraModel:
    fx = args.fx if args.fx else 0.5 * width / __import__("math").tan(__import__("math").radians(args.hfov / 2))
    return CameraModel(
        fx=fx,
        fy=fx,
        cx=width / 2,
        cy=height * args.horizon,
        width=width,
        height=height,
        camera_height_m=args.height_m,
        pitch_rad=0.0,
    )


def draw(frame, result, naive=False):
    vis = frame.copy()
    for veh in result.vehicles:
        d = veh.detection
        color = (80, 80, 255) if naive else ((0, 200, 255) if veh.low_confidence else (80, 220, 120))
        cv2.rectangle(vis, (int(d.x1), int(d.y1)), (int(d.x2), int(d.y2)), color, 2)
        label = f"{veh.fused_m:.1f}m" if not naive else f"{veh.naive_m:.1f}m"
        if not naive:
            label += f" ±{(veh.band_high_m - veh.fused_m):.1f} d={veh.doubt:.2f}"
        cv2.putText(vis, label, (int(d.x1), max(16, int(d.y1) - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, color, 1, cv2.LINE_AA)
    cv2.putText(vis, f"{result.fcw_state}  doubt={result.frame_doubt:.2f}", (12, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (240, 240, 240), 2)
    return vis


def iter_frames(source: Path):
    if source.is_dir():
        for path in sorted(source.glob("*")):
            if path.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
                img = cv2.imread(str(path))
                if img is not None:
                    yield path.name, img
        return
    cap = cv2.VideoCapture(str(source))
    idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        yield f"{idx:06d}", frame
        idx += 1
    cap.release()


def main() -> None:
    p = argparse.ArgumentParser(description="DepthDoubt AI camera-only distance CLI")
    p.add_argument("--source", required=True, help="image, folder, or video")
    p.add_argument("--out", default="depthdoubt-out", help="output folder")
    p.add_argument("--weights", default="yolov8n.pt")
    p.add_argument("--imgsz", type=int, default=640)
    p.add_argument("--height-m", type=float, default=1.35)
    p.add_argument("--hfov", type=float, default=70.0)
    p.add_argument("--fx", type=float, default=0.0)
    p.add_argument("--horizon", type=float, default=0.48, help="principal point as a fraction of image height")
    p.add_argument("--max-frames", type=int, default=0)
    args = p.parse_args()

    source = Path(args.source)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    detector = TorchYoloDetector(args.weights, imgsz=args.imgsz)
    writer = None
    records = []
    n = 0
    for name, frame in iter_frames(source if source.exists() else Path(args.source)):
        h, w = frame.shape[:2]
        cam = camera_from_args(args, w, h)
        dets = detector.detect(frame)
        naive = NaivePipeline(cam).run(frame, dets)
        smart = DepthDoubtPipeline(cam).run(frame, dets)
        vis = draw(frame, smart)
        cv2.imwrite(str(out / f"{Path(name).stem}_doubt.jpg"), vis)
        records.append(
            {
                "frame": name,
                "fcw": smart.fcw_state,
                "doubt": smart.frame_doubt,
                "naive_fcw": naive.fcw_state,
                "vehicles": [
                    {
                        "cls": v.detection.cls,
                        "fused_m": v.fused_m,
                        "band": [v.band_low_m, v.band_high_m],
                        "doubt": v.doubt,
                        "naive_m": v.naive_m,
                    }
                    for v in smart.vehicles
                ],
            }
        )
        n += 1
        if args.max_frames and n >= args.max_frames:
            break
    (out / "results.json").write_text(json.dumps(records, indent=2))
    print(f"wrote {n} frames to {out}")


if __name__ == "__main__":
    main()
