"""CLI: run CueDoubt on a video, an image folder, or one KITTI frame."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

import cv2

from .depth import MetricDepth
from .detect import YoloXDetector
from .geometry import Camera, parse_p2
from .pipeline import CueDoubtPipeline, NaivePipeline
from .visualize import side_by_side


def default_model_dir() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    project = os.path.dirname(here)
    candidates = [
        os.environ.get("MODEL_DIR", ""),
        os.path.join(project, "models"),
        os.path.join(os.path.dirname(project), "data", "models"),
        "/workspace/data/models",
    ]
    for c in candidates:
        if c and os.path.isfile(os.path.join(c, "yolox_nano.onnx")):
            return c
    return candidates[2]


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="CueDoubt AI — monocular distance with self-doubt")
    p.add_argument("--source", required=True, help="Video file, image, or directory of images")
    p.add_argument("--out", default="cuedoubt_out", help="Output directory")
    p.add_argument("--model-dir", default=None)
    p.add_argument("--calib", default=None, help="Optional KITTI calib file for intrinsics")
    p.add_argument("--fx", type=float, default=721.5)
    p.add_argument("--fy", type=float, default=721.5)
    p.add_argument("--cx", type=float, default=None)
    p.add_argument("--cy", type=float, default=None)
    p.add_argument("--height", type=float, default=1.65, help="Camera height above road, metres")
    p.add_argument("--max-frames", type=int, default=0)
    p.add_argument("--no-depth", action="store_true", help="Skip the metric depth model")
    return p


def iter_frames(source: str):
    if os.path.isdir(source):
        names = sorted(
            n for n in os.listdir(source) if n.lower().endswith((".png", ".jpg", ".jpeg", ".bmp"))
        )
        for n in names:
            img = cv2.imread(os.path.join(source, n))
            if img is not None:
                yield n, img
        return
    if source.lower().endswith((".png", ".jpg", ".jpeg", ".bmp")):
        img = cv2.imread(source)
        if img is None:
            raise SystemExit(f"could not read {source}")
        yield os.path.basename(source), img
        return
    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        raise SystemExit(f"could not open {source}")
    idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        yield f"{idx:06d}.png", frame
        idx += 1
    cap.release()


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    model_dir = args.model_dir or default_model_dir()
    det_path = os.path.join(model_dir, "yolox_nano.onnx")
    depth_path = os.path.join(model_dir, "depth_anything_v2_metric_vkitti_vits_518.onnx")
    if not os.path.isfile(det_path):
        raise SystemExit(f"missing detector weights: {det_path} (run scripts/download_models.sh)")

    # Peek first frame for default principal point.
    frames = list(iter_frames(args.source))
    if not frames:
        raise SystemExit("no frames found")
    h, w = frames[0][1].shape[:2]
    if args.calib:
        cam = parse_p2(args.calib)
        cam.height_m = args.height
    else:
        cam = Camera(
            fx=args.fx,
            fy=args.fy,
            cx=args.cx if args.cx is not None else w / 2.0,
            cy=args.cy if args.cy is not None else h / 2.0,
            height_m=args.height,
        )

    detector = YoloXDetector(det_path)
    depth_model = None if args.no_depth or not os.path.isfile(depth_path) else MetricDepth(depth_path)
    naive = NaivePipeline(cam)
    smart = CueDoubtPipeline(cam, detector=detector, depth_model=depth_model)

    os.makedirs(args.out, exist_ok=True)
    records = []
    writer = None
    t_all = []
    limit = args.max_frames if args.max_frames > 0 else len(frames)
    for i, (name, image) in enumerate(frames[:limit]):
        t0 = time.perf_counter()
        dets = detector.detect(image)
        naive_res = naive.run_detections(dets, image.shape[1])
        smart_res = smart.run(image, dets=dets)
        dt = (time.perf_counter() - t0) * 1000.0
        t_all.append(dt)
        vis = side_by_side(image, naive_res, smart_res)
        out_img = os.path.join(args.out, f"frame_{i:06d}.png")
        cv2.imwrite(out_img, vis)
        if writer is None and not args.source.lower().endswith((".png", ".jpg", ".jpeg", ".bmp")) and not os.path.isdir(args.source):
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            writer = cv2.VideoWriter(os.path.join(args.out, "cuedoubt.mp4"), fourcc, 10.0, (vis.shape[1], vis.shape[0]))
        if writer is not None:
            writer.write(vis)
        records.append(
            {
                "frame": name,
                "latency_ms": dt,
                "horizon_v": smart_res.horizon_v,
                "vehicles": [
                    {
                        "bbox": list(v.detection.bbox),
                        "cls": v.detection.cls,
                        "score": v.detection.score,
                        "z_m": v.z_m,
                        "doubt": v.doubt,
                        "band": [v.band_lo, v.band_hi],
                        "cues": v.cues,
                        "warning": v.warning,
                        "naive_z_m": naive_res.vehicles[j].z_m if j < len(naive_res.vehicles) else None,
                    }
                    for j, v in enumerate(smart_res.vehicles)
                ],
            }
        )
        print(f"{name}: {len(smart_res.vehicles)} vehicles, {dt:.1f} ms", flush=True)
    if writer is not None:
        writer.release()
    summary = {
        "frames": len(records),
        "latency_ms_avg": float(sum(t_all) / max(len(t_all), 1)),
        "camera": {"fx": cam.fx, "fy": cam.fy, "cx": cam.cx, "cy": cam.cy, "height_m": cam.height_m},
        "depth_model": depth_model is not None,
    }
    with open(os.path.join(args.out, "run.json"), "w", encoding="utf-8") as f:
        json.dump({"summary": summary, "frames": records}, f, indent=2)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
