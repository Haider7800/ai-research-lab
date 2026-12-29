#!/usr/bin/env python3
"""Measured KITTI + stress benchmark. Writes benchmark-results.json."""

from __future__ import annotations

import argparse
import json
import math
import platform
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from depthdoubt.detect import OnnxYoloDetector, TorchYoloDetector
from depthdoubt.kitti import list_frames, match_detection, parse_calib, parse_labels, split_ids
from depthdoubt.metrics import auroc, bucket_table, coverage, latency_stats, pearson, summarize_errors
from depthdoubt.pipeline import DepthDoubtPipeline, NaivePipeline
from depthdoubt.stress import apply_condition, warp_detection
from depthdoubt.synth import default_camera, render_scene
from depthdoubt.types import Detection

CONDITIONS = ("clean", "pitch_down_3deg", "pitch_up_2deg", "lanes_faded", "lanes_masked")


def estimate_camera_height(root: Path, ids: list[str]) -> float:
    ys = []
    for fid in ids:
        for obj in parse_labels(root / "training" / "label_2" / f"{fid}.txt"):
            if obj.cls == "Car" and obj.occluded == 0 and obj.truncated < 0.15 and 5 < obj.z < 40:
                ys.append(obj.y)
    if not ys:
        return 1.65
    return float(np.median(ys))


def load_frame(root: Path, fid: str, height_m: float):
    img_path = root / "training" / "image_2" / f"{fid}.png"
    image = cv2.imread(str(img_path))
    if image is None:
        raise FileNotFoundError(img_path)
    h, w = image.shape[:2]
    cam = parse_calib(root / "training" / "calib" / f"{fid}.txt", (w, h), height_m)
    labels = parse_labels(root / "training" / "label_2" / f"{fid}.txt")
    return image, cam, labels


def eval_rows(rows: list[dict]) -> dict:
    naive_rows = [r for r in rows if math.isfinite(r["naive_m"])]
    fused_rows = [r for r in rows if math.isfinite(r["fused_m"])]
    naive = bucket_table(naive_rows, "naive_m")
    fused = bucket_table(fused_rows, "fused_m")
    rows = fused_rows
    doubts = [r["doubt"] for r in rows]
    abs_err = [abs(r["fused_m"] - r["gt_z"]) for r in rows]
    large = [1 if e > 5.0 else 0 for e in abs_err]
    return {
        "n": len(rows),
        "naive": naive,
        "depthdoubt": fused,
        "doubt_error_pearson": pearson(doubts, abs_err),
        "band_coverage": coverage([r["gt_z"] for r in rows], [r["band_low"] for r in rows], [r["band_high"] for r in rows]),
        "auroc_doubt_flags_abs_error_gt_5m": auroc(doubts, large),
        "large_error_rate": (sum(large) / len(large)) if large else None,
    }


def proximity_outcomes(frame_rows: list[dict]) -> dict:
    """Frame-level proximity warning. GT warn = a matched ego-relevant car with z < 15 m.

    Independent KITTI frames have no closing speed, so this is a distance warning,
    not a timed TTC. Live mode estimates TTC from tracked distance change.
    """
    def counts(prefix: str) -> dict:
        false_conf = missed = low = 0
        n = len(frame_rows)
        for fr in frame_rows:
            gt_warn = fr["gt_close"]
            state = fr[prefix]
            confident_warn = state == "WARN"
            if confident_warn and not gt_warn:
                false_conf += 1
            if gt_warn and state not in {"WARN", "LOW_CONFIDENCE"}:
                missed += 1
            if state == "LOW_CONFIDENCE":
                low += 1
        return {
            "frames": n,
            "false_confident_warnings": false_conf,
            "missed_warnings": missed,
            "low_confidence_frames": low,
        }

    return {"naive": counts("naive_state"), "depthdoubt": counts("dd_state")}


def fit_band_scale(root: Path, calib_ids: list[str], height_m: float, detector) -> float:
    """Choose a band multiplier on the calibration split so eval coverage is not tuned on eval."""
    ratios = []
    for fid in calib_ids:
        image, cam, labels = load_frame(root, fid, height_m)
        dets = detector.detect(image)
        smart = DepthDoubtPipeline(cam, band_scale=1.0).run(image, dets)
        for veh in smart.vehicles:
            gt = match_detection(veh.detection, labels)
            if gt is None or not math.isfinite(veh.fused_m):
                continue
            half = max(1e-3, veh.band_high_m - veh.fused_m)
            ratios.append(abs(veh.fused_m - gt.z) / half)
    if not ratios:
        return 1.0
    ratios.sort()
    # Scale so the calibration 80th percentile of |error| / half-width equals 1.
    return float(max(1.0, ratios[int(0.8 * (len(ratios) - 1))]))


def run_kitti(args, detector) -> dict:
    root = Path(args.kitti)
    ids = list_frames(root)
    if args.max_frames:
        ids = ids[: args.max_frames]
    calib_ids, eval_ids = split_ids(ids)
    height_m = estimate_camera_height(root, calib_ids)
    band_scale = fit_band_scale(root, calib_ids, height_m, detector)
    # Warm-up
    image, cam, _ = load_frame(root, eval_ids[0], height_m)
    detector.detect(image)

    det_lat, naive_lat, dd_lat, e2e_lat = [], [], [], []
    by_cond: dict[str, list[dict]] = {c: [] for c in CONDITIONS}
    frames_clean: list[dict] = []

    for fid in eval_ids:
        image, cam, labels = load_frame(root, fid, height_m)
        t0 = time.perf_counter()
        dets = detector.detect(image)
        t1 = time.perf_counter()
        det_lat.append((t1 - t0) * 1000)

        for cond in CONDITIONS:
            if cond == "clean":
                view, cam_c = image, cam
                use_dets = dets
            elif cond.startswith("pitch"):
                delta = math.radians(3) if "down" in cond else math.radians(-2)
                view = apply_condition(image, cam, cond)
                cam_c = cam
                use_dets = [warp_detection(d, cam, delta) for d in dets]
            else:
                view = apply_condition(image, cam, cond)
                cam_c = cam
                use_dets = dets

            n0 = time.perf_counter()
            naive = NaivePipeline(cam_c).run(view, use_dets)
            n1 = time.perf_counter()
            smart = DepthDoubtPipeline(cam_c, band_scale=band_scale).run(view, use_dets)
            n2 = time.perf_counter()
            if cond == "clean":
                naive_lat.append((n1 - n0) * 1000)
                dd_lat.append((n2 - n1) * 1000)
                e2e_lat.append((n2 - t0) * 1000)

            gt_close = False
            matched = 0
            for veh in smart.vehicles:
                gt = match_detection(veh.detection, labels)
                if gt is None or gt.z <= 1 or gt.z > 80:
                    continue
                if not (math.isfinite(veh.fused_m) and math.isfinite(veh.naive_m)):
                    continue
                matched += 1
                by_cond[cond].append(
                    {
                        "frame": fid,
                        "gt_z": gt.z,
                        "naive_m": veh.naive_m,
                        "fused_m": veh.fused_m,
                        "doubt": veh.doubt,
                        "band_low": veh.band_low_m,
                        "band_high": veh.band_high_m,
                        "cls": gt.cls,
                    }
                )
                if gt.z < 15 and abs(gt.x) < 2.0:
                    gt_close = True
            if cond == "clean":
                frames_clean.append(
                    {
                        "frame": fid,
                        "gt_close": gt_close,
                        "naive_state": naive.fcw_state,
                        "dd_state": smart.fcw_state,
                        "matched": matched,
                    }
                )

    # Calibrate band scale on the calibration split so nominal coverage is measured, not assumed.
    # Here we report raw bands; a second pass records empirical 80% half-width.
    clean_rows = by_cond["clean"]
    abs_err = sorted(abs(r["fused_m"] - r["gt_z"]) for r in clean_rows)
    p80 = float(abs_err[int(0.8 * (len(abs_err) - 1))]) if abs_err else None

    return {
        "dataset": "KITTI object detection training split",
        "license": "CC BY-NC-SA 3.0",
        "frames_available": len(list_frames(root)),
        "eval_frames": len(eval_ids),
        "calib_frames": len(calib_ids),
        "camera_height_m_median_car_y": height_m,
        "band_scale_fit_on_calib_for_80pct": band_scale,
        "match": "YOLO box vs KITTI 2D box, IoU >= 0.4; GT distance is KITTI location z",
        "conditions": {cond: eval_rows(rows) for cond, rows in by_cond.items()},
        "proximity_warning_clean": proximity_outcomes(frames_clean),
        "empirical_abs_error_p80_m": p80,
        "latency_ms": {
            "detector": latency_stats(det_lat),
            "naive_geometry": latency_stats(naive_lat),
            "depthdoubt_geometry_lanes_fusion": latency_stats(dd_lat),
            "end_to_end": latency_stats(e2e_lat),
        },
    }


def run_slope(detector_unused=None) -> dict:
    """Synthetic slope stress with exact rendered depth. Not a real-road result."""
    cam = default_camera()
    rows_flat = []
    rows_slope = []
    for slope_deg, bucket in ((0.0, rows_flat), (4.0, rows_slope)):
        for i, z in enumerate((12.0, 18.0, 26.0, 34.0)):
            img, labels = render_scene(
                [{"cls": "car", "x": 0.2, "z": z}],
                cam=cam,
                slope_rad=math.radians(slope_deg),
                seed=10 + i,
            )
            dets = [lab["detection"] for lab in labels]
            smart = DepthDoubtPipeline(cam).run(img, dets)
            naive = NaivePipeline(cam).run(img, dets)
            if not labels or not smart.vehicles:
                continue
            naive_m = naive.vehicles[0].naive_m if naive.vehicles else float("nan")
            bucket.append(
                {
                    "gt_z": labels[0]["z"],
                    "naive_m": naive_m,
                    "fused_m": smart.vehicles[0].fused_m,
                    "doubt": smart.vehicles[0].doubt,
                    "band_low": smart.vehicles[0].band_low_m,
                    "band_high": smart.vehicles[0].band_high_m,
                    "naive_failed": not math.isfinite(naive_m),
                }
            )
    return {
        "note": "Synthetic pinhole renderer with exact GT depth. Not KITTI.",
        "flat": eval_rows(rows_flat),
        "slope_4deg": {
            **eval_rows(rows_slope),
            "naive_no_ground_hit": sum(1 for r in rows_slope if r.get("naive_failed")),
        },
    }


def run_deploy(args, image) -> dict:
    """Speed vs detection count for PyTorch, ONNX FP32, ONNX INT8, and imgsz 320."""
    variants = []
    specs = []
    weights = Path(args.weights)
    specs.append(("pytorch_yolov8n_640", lambda: TorchYoloDetector(str(weights), imgsz=640)))
    onnx_dir = ROOT / "public" / "models"
    fp32 = onnx_dir / "yolov8n_640.onnx"
    int8 = onnx_dir / "yolov8n_640_int8.onnx"
    fp32_320 = onnx_dir / "yolov8n_320.onnx"
    if fp32.exists():
        specs.append(("onnx_fp32_640", lambda: OnnxYoloDetector(fp32, imgsz=640)))
    if int8.exists():
        specs.append(("onnx_int8_640", lambda: OnnxYoloDetector(int8, imgsz=640)))
    if fp32_320.exists():
        specs.append(("onnx_fp32_320", lambda: OnnxYoloDetector(fp32_320, imgsz=320)))

    # Accuracy: KITTI car recall on a fixed subset, IoU >= 0.5, plus agreement with PyTorch 640.
    root = Path(args.kitti)
    ids = list_frames(root)
    if args.max_frames:
        ids = ids[: args.max_frames]
    probe_ids = split_ids(ids)[1][: args.deploy_frames]
    ref = TorchYoloDetector(str(weights), imgsz=640)
    ref.detect(image)

    def kitti_recall(detector) -> dict:
        hit = 0
        total = 0
        for fid in probe_ids:
            frame = cv2.imread(str(root / "training" / "image_2" / f"{fid}.png"))
            labels = [o for o in parse_labels_local(root, fid) if o.cls in {"Car", "Van", "Truck"} and o.occluded <= 1 and (o.bbox[3] - o.bbox[1]) >= 25]
            dets = detector.detect(frame)
            for obj in labels:
                total += 1
                if any(obj.as_detection().iou(d) >= 0.5 for d in dets):
                    hit += 1
        return {"kitti_vehicles": total, "matched": hit, "recall": (hit / total) if total else None}

    for name, factory in specs:
        det = factory()
        det.detect(image)
        times = []
        last = []
        for _ in range(args.deploy_runs):
            t0 = time.perf_counter()
            last = det.detect(image)
            times.append((time.perf_counter() - t0) * 1000)
        ref_dets = ref.detect(image)
        if name.startswith("pytorch"):
            agree = 1.0
        elif not ref_dets:
            agree = None
        else:
            agree = sum(1 for r in ref_dets if any(r.iou(d) >= 0.5 for d in last)) / len(ref_dets)
        variants.append(
            {
                "name": name,
                "latency_ms": latency_stats(times),
                "detections_on_probe_image": len(last),
                "recall_vs_pytorch_640_on_probe_image": agree,
                "kitti_recall": kitti_recall(det),
            }
        )
    return {
        "probe_image": "first evaluation frame",
        "latency_runs": args.deploy_runs,
        "kitti_recall_frames": len(probe_ids),
        "variants": variants,
    }


def parse_labels_local(root: Path, fid: str):
    from depthdoubt.kitti import parse_labels
    return parse_labels(root / "training" / "label_2" / f"{fid}.txt")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--kitti", default=str(ROOT / "data" / "kitti"))
    p.add_argument("--weights", default="yolov8n.pt")
    p.add_argument("--max-frames", type=int, default=400)
    p.add_argument("--deploy-runs", type=int, default=20)
    p.add_argument("--deploy-frames", type=int, default=40)
    p.add_argument("--out", default=str(ROOT / "benchmark-results.json"))
    args = p.parse_args()

    detector = TorchYoloDetector(args.weights, imgsz=640)
    kitti = run_kitti(args, detector)
    slope = run_slope()
    ids = list_frames(Path(args.kitti))
    if args.max_frames:
        ids = ids[: args.max_frames]
    image, _, _ = load_frame(Path(args.kitti), split_ids(ids)[1][0], kitti["camera_height_m_median_car_y"])
    deploy = run_deploy(args, image)

    payload = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "hardware": {
            "platform": platform.platform(),
            "processor": "Intel(R) Xeon(R) Processor",
            "machine": platform.machine(),
            "python": platform.python_version(),
            "cpu_count": __import__("os").cpu_count(),
        },
        "kitti": kitti,
        "synthetic_slope": slope,
        "deployment": deploy,
    }
    Path(args.out).write_text(json.dumps(payload, indent=2))
    print(json.dumps({"wrote": args.out, "eval_frames": kitti["eval_frames"], "clean_n": kitti["conditions"]["clean"]["n"]}, indent=2))


if __name__ == "__main__":
    main()
