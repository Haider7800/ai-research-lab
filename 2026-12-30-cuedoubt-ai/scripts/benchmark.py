#!/usr/bin/env python3
"""Measured KITTI benchmark for CueDoubt AI.

Calibrates conformal bands and the doubt threshold on a Chen-train subset,
then scores a held-out Chen-val subset under clean and stress conditions.
Writes results/benchmark-results.json and results/per_object.csv.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import platform
import sys
import time
from datetime import datetime, timezone

import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

from cuedoubt.depth import MetricDepth
from cuedoubt.detect import Detection, YoloXDetector
from cuedoubt.fcw import RANGE_WARN_M, in_ego_lane_box
from cuedoubt.fusion import fit_conformal
from cuedoubt.geometry import Camera
from cuedoubt.kitti import VEHICLE_TYPES, load_camera, load_split_ids, median_camera, read_labels
from cuedoubt.metrics import auroc, by_bucket, coverage, latency_stats, match_detections, pearson, spearman, summarize_errors
from cuedoubt.pipeline import CueDoubtPipeline, NaivePipeline
from cuedoubt.stress import apply_lane_degrade, apply_pitch, apply_slope


def repo_data_root() -> str:
    env = os.environ.get("KITTI_ROOT")
    if env:
        return env
    candidates = [
        os.path.join(os.path.dirname(ROOT), "data", "kitti"),
        os.path.join(ROOT, "data", "kitti"),
        "/workspace/data/kitti",
    ]
    for c in candidates:
        if os.path.isdir(os.path.join(c, "training", "label_2")):
            return c
    return candidates[0]


def model_dir() -> str:
    env = os.environ.get("MODEL_DIR")
    if env:
        return env
    candidates = [
        os.path.join(ROOT, "models"),
        os.path.join(os.path.dirname(ROOT), "data", "models"),
        "/workspace/data/models",
    ]
    for c in candidates:
        if os.path.isfile(os.path.join(c, "yolox_nano.onnx")):
            return c
    return candidates[1]


def image_path(kitti_root: str, fid: str) -> str:
    return os.path.join(kitti_root, "training", "image_2", f"{fid}.png")


def label_path(kitti_root: str, fid: str) -> str:
    return os.path.join(kitti_root, "training", "label_2", f"{fid}.txt")


def gt_as_detections(gts) -> list[Detection]:
    out = []
    for g in gts:
        cls = "truck" if g.kind == "Truck" else "car"
        out.append(Detection(bbox=g.bbox, score=1.0, cls=cls))
    return out


def estimate_height(kitti_root: str, ids: list[str]) -> float:
    ys = []
    for fid in ids:
        for obj in read_labels(label_path(kitti_root, fid)):
            if obj.kind in VEHICLE_TYPES and 1.0 < obj.y < 2.6:
                ys.append(obj.y)
    if not ys:
        return 1.65
    return float(np.median(ys))


def collect_matches(vehicles, gts, image_w):
    dets = [v.detection for v in vehicles]
    matches = match_detections(dets, gts, iou_thr=0.5)
    rows = []
    for di, gi, iou in matches:
        veh = vehicles[di]
        gt = gts[gi]
        if veh.z_m is None:
            continue
        rows.append(
            {
                "gt_z": gt.z,
                "gt_x": gt.x,
                "pred_z": veh.z_m,
                "doubt": veh.doubt,
                "band_lo": veh.band_lo,
                "band_hi": veh.band_hi,
                "iou": iou,
                "warning": veh.warning,
                "confident": veh.warning_confident,
                "in_ego_lane": veh.in_ego_lane,
                "kind": gt.kind,
                "needed": bool(gt.z < RANGE_WARN_M and in_ego_lane_box(gt.bbox, image_w)),
            }
        )
    return rows, len(matches), len(gts), len(dets)


def pack_condition(rows: list[dict], naive_rows: list[dict]) -> dict:
    def arrays(rs, key):
        return np.array([r[key] for r in rs], dtype=np.float64)

    out = {"n_matched": len(rows)}
    if not rows:
        return out
    gt = arrays(rows, "gt_z")
    pred = arrays(rows, "pred_z")
    out["cuedoubt"] = by_bucket(gt, pred)
    # Align naive rows by index — caller appends in the same match order.
    if naive_rows and len(naive_rows) == len(rows):
        npred = arrays(naive_rows, "pred_z")
        out["naive"] = by_bucket(gt, npred)
        n_lo = np.array([r["band_lo"] if r["band_lo"] is not None else r["pred_z"] for r in naive_rows])
        n_hi = np.array([r["band_hi"] if r["band_hi"] is not None else r["pred_z"] for r in naive_rows])
        out["naive_band"] = coverage(gt, n_lo, n_hi)
    doubt = arrays(rows, "doubt")
    abs_err = np.abs(pred - gt)
    out["doubt_vs_abs_error_pearson"] = pearson(doubt, abs_err)
    out["doubt_vs_abs_error_spearman"] = spearman(doubt, abs_err)
    out["auroc_abs_error_gt_3m"] = auroc(doubt, (abs_err > 3.0).astype(np.int32))
    out["auroc_absrel_gt_0.20"] = auroc(doubt, ((abs_err / np.maximum(gt, 1e-3)) > 0.20).astype(np.int32))
    lo = np.array([r["band_lo"] if r["band_lo"] is not None else r["pred_z"] for r in rows])
    hi = np.array([r["band_hi"] if r["band_hi"] is not None else r["pred_z"] for r in rows])
    out["conformal_band"] = coverage(gt, lo, hi)
    # High-doubt vs low-doubt error
    if len(doubt) >= 8:
        thr = float(np.median(doubt))
        hi_sel = doubt >= thr
        lo_sel = ~hi_sel
        out["mae_high_doubt_half_m"] = float(np.mean(abs_err[hi_sel])) if np.any(hi_sel) else None
        out["mae_low_doubt_half_m"] = float(np.mean(abs_err[lo_sel])) if np.any(lo_sel) else None

    def fcw_counts(rs, system):
        false_conf = missed = abstain_needed = needed_n = warn_n = 0
        for r in rs:
            needed = r["needed"]
            if needed:
                needed_n += 1
            warned = r["warning"] == "WARN" and r["confident"]
            if warned:
                warn_n += 1
            if warned and not needed:
                false_conf += 1
            if needed and not warned:
                missed += 1
            if needed and r["warning"] == "LOW_CONFIDENCE":
                abstain_needed += 1
        return {
            "needed": needed_n,
            "confident_warnings": warn_n,
            "false_confident_warnings": false_conf,
            "missed_warnings": missed,
            "low_confidence_on_needed": abstain_needed,
        }

    out["fcw_cuedoubt"] = fcw_counts(rows, "dd")
    if naive_rows and len(naive_rows) == len(rows):
        out["fcw_naive"] = fcw_counts(naive_rows, "naive")
    return out


def run_frame(image, gts, detector, depth_model, naive, smart, use_gt_boxes: bool):
    if use_gt_boxes:
        dets = gt_as_detections(gts)
    else:
        dets = detector.detect(image)
    naive_res = naive.run_detections(dets, image.shape[1])
    smart_res = smart.run(image, dets=dets)
    return dets, naive_res, smart_res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kitti", default=repo_data_root())
    ap.add_argument("--models", default=model_dir())
    ap.add_argument("--calib-frames", type=int, default=80)
    ap.add_argument("--eval-frames", type=int, default=160)
    ap.add_argument("--stress-frames", type=int, default=60)
    ap.add_argument("--seed", type=int, default=20261230)
    ap.add_argument("--out", default=os.path.join(ROOT, "results"))
    args = ap.parse_args()

    kitti = args.kitti
    img_dir = os.path.join(kitti, "training", "image_2")
    if not os.path.isdir(img_dir) or len(os.listdir(img_dir)) < 100:
        raise SystemExit(f"KITTI images not found under {img_dir}. Run scripts/download_kitti.sh")

    train_ids = load_split_ids(os.path.join(ROOT, "splits", "chen_train.txt"))
    val_ids = load_split_ids(os.path.join(ROOT, "splits", "chen_val.txt"))
    rng = np.random.default_rng(args.seed)
    # Keep frames that actually have an image on disk.
    train_ids = [i for i in train_ids if os.path.isfile(image_path(kitti, i))]
    val_ids = [i for i in val_ids if os.path.isfile(image_path(kitti, i))]
    calib_ids = list(rng.choice(train_ids, size=min(args.calib_frames, len(train_ids)), replace=False))
    eval_ids = list(rng.choice(val_ids, size=min(args.eval_frames, len(val_ids)), replace=False))
    stress_ids = eval_ids[: min(args.stress_frames, len(eval_ids))]

    height = estimate_height(kitti, calib_ids)
    cam = median_camera(kitti, calib_ids)
    cam.height_m = height
    print(f"Fixed camera fx={cam.fx:.2f} fy={cam.fy:.2f} cx={cam.cx:.2f} cy={cam.cy:.2f} H={cam.height_m:.3f}", flush=True)

    detector = YoloXDetector(os.path.join(args.models, "yolox_nano.onnx"))
    depth_model = MetricDepth(os.path.join(args.models, "depth_anything_v2_metric_vkitti_vits_518.onnx"))
    naive = NaivePipeline(cam)
    smart = CueDoubtPipeline(cam, detector=detector, depth_model=depth_model, bands=None, doubt_thr=0.35)

    # Warm-up
    warm = cv2.imread(image_path(kitti, eval_ids[0]))
    _ = detector.detect(warm)
    _ = depth_model.infer(warm)

    # ---- calibration pass (YOLO matches on train subset) ----
    calib_doubts, calib_errs = [], []
    print(f"Calibrating on {len(calib_ids)} train frames...", flush=True)
    for k, fid in enumerate(calib_ids):
        image = cv2.imread(image_path(kitti, fid))
        gts = read_labels(label_path(kitti, fid))
        dets = detector.detect(image)
        smart_res = smart.run(image, dets=dets)
        rows, *_ = collect_matches(smart_res.vehicles, gts, image.shape[1])
        for r in rows:
            calib_doubts.append(r["doubt"])
            calib_errs.append(abs(r["pred_z"] - r["gt_z"]))
        if (k + 1) % 10 == 0:
            print(f"  calib {k+1}/{len(calib_ids)} matches={len(calib_doubts)}", flush=True)

    calib_doubts = np.array(calib_doubts, dtype=np.float64)
    calib_errs = np.array(calib_errs, dtype=np.float64)
    bands = fit_conformal(calib_doubts, calib_errs, alpha=0.10, n_bins=3)
    doubt_thr = float(np.quantile(calib_doubts, 0.70)) if calib_doubts.size else 0.35
    smart.bands = bands
    smart.doubt_thr = doubt_thr
    print(f"Conformal half-widths {bands.half_widths} edges {bands.edges} doubt_thr={doubt_thr:.4f}", flush=True)

    os.makedirs(args.out, exist_ok=True)
    per_object_path = os.path.join(args.out, "per_object.csv")
    csv_fields = [
        "condition", "frame", "mode", "system", "gt_z", "gt_x", "pred_z", "abs_err",
        "doubt", "band_lo", "band_hi", "iou", "warning", "confident", "needed", "kind",
    ]
    csv_f = open(per_object_path, "w", newline="", encoding="utf-8")
    writer = csv.DictWriter(csv_f, fieldnames=csv_fields)
    writer.writeheader()

    def eval_condition(name, ids, transform=None, mode="yolo"):
        dd_rows, nv_rows = [], []
        det_tp = det_gt = det_pred = 0
        lat_dd, lat_nv = [], []
        vp_ok = 0
        for fid in ids:
            image = cv2.imread(image_path(kitti, fid))
            gts = read_labels(label_path(kitti, fid))
            if transform is not None:
                stressed = transform(image, gts, cam, fid)
                image, gts = stressed.image, stressed.objects
            t0 = time.perf_counter()
            if mode == "yolo":
                dets = detector.detect(image)
            else:
                dets = gt_as_detections(gts)
            t1 = time.perf_counter()
            naive_res = naive.run_detections(dets, image.shape[1])
            t2 = time.perf_counter()
            smart_res = smart.run(image, dets=dets)
            t3 = time.perf_counter()
            lat_nv.append((t2 - t0) * 1000.0)
            lat_dd.append((t3 - t0) * 1000.0)
            if smart_res.vp is not None and smart_res.vp.ok:
                vp_ok += 1
            dd_m, n_match, n_gt, n_det = collect_matches(smart_res.vehicles, gts, image.shape[1])
            nv_m, *_ = collect_matches(naive_res.vehicles, gts, image.shape[1])
            # Pair naive and cuedoubt rows by GT via re-matching independently; keep only
            # matches that exist for both systems (same detection index, since dets are shared).
            dd_by = {(round(r["gt_z"], 4), round(r["gt_x"], 4)): r for r in dd_m}
            nv_by = {(round(r["gt_z"], 4), round(r["gt_x"], 4)): r for r in nv_m}
            keys = [k for k in dd_by if k in nv_by]
            for key in keys:
                rd, rn = dd_by[key], nv_by[key]
                dd_rows.append(rd)
                nv_rows.append(rn)
                for system, row in (("cuedoubt", rd), ("naive", rn)):
                    writer.writerow(
                        {
                            "condition": name,
                            "frame": fid,
                            "mode": mode,
                            "system": system,
                            "gt_z": f"{row['gt_z']:.4f}",
                            "gt_x": f"{row['gt_x']:.4f}",
                            "pred_z": f"{row['pred_z']:.4f}",
                            "abs_err": f"{abs(row['pred_z'] - row['gt_z']):.4f}",
                            "doubt": f"{row['doubt']:.4f}",
                            "band_lo": "" if row["band_lo"] is None else f"{row['band_lo']:.4f}",
                            "band_hi": "" if row["band_hi"] is None else f"{row['band_hi']:.4f}",
                            "iou": f"{row['iou']:.4f}",
                            "warning": row["warning"],
                            "confident": int(row["confident"]),
                            "needed": int(row["needed"]),
                            "kind": row["kind"],
                        }
                    )
            det_tp += n_match
            det_gt += n_gt
            det_pred += n_det
        packed = pack_condition(dd_rows, nv_rows)
        packed["frames"] = len(ids)
        packed["vp_ok_frames"] = vp_ok
        packed["vp_ok_rate"] = vp_ok / max(len(ids), 1)
        packed["detection"] = {
            "matched": det_tp,
            "gt_vehicles": det_gt,
            "detections": det_pred,
            "recall_at_iou50": det_tp / max(det_gt, 1),
        }
        packed["latency_ms_naive"] = latency_stats(lat_nv)
        packed["latency_ms_cuedoubt"] = latency_stats(lat_dd)
        return packed

    conditions = {}
    print("Evaluating clean val...", flush=True)
    conditions["clean_yolo"] = eval_condition("clean", eval_ids, None, "yolo")
    print("  clean yolo MAE dd", conditions["clean_yolo"].get("cuedoubt", {}).get("all"), flush=True)
    conditions["clean_gtboxes"] = eval_condition("clean", eval_ids, None, "gtboxes")
    print("  clean gt MAE dd", conditions["clean_gtboxes"].get("cuedoubt", {}).get("all"), flush=True)

    def pitch_tf(deg):
        def _fn(image, gts, cam, fid):
            return apply_pitch(image, gts, cam, deg)
        return _fn

    def slope_tf(deg):
        def _fn(image, gts, cam, fid):
            return apply_slope(image, gts, cam, deg)
        return _fn

    def lane_tf(image, gts, cam, fid):
        return apply_lane_degrade(image, gts, cam, seed=int(fid) + 17)

    stress_plan = [
        ("pitch_+3deg", pitch_tf(3.0)),
        ("pitch_-3deg", pitch_tf(-3.0)),
        ("slope_+3deg", slope_tf(3.0)),
        ("lanes_degraded", lane_tf),
    ]
    for name, tf in stress_plan:
        print(f"Evaluating stress {name}...", flush=True)
        conditions[f"{name}_yolo"] = eval_condition(name, stress_ids, tf, "yolo")
        conditions[f"{name}_gtboxes"] = eval_condition(name, stress_ids, tf, "gtboxes")
        mae = conditions[f"{name}_gtboxes"].get("cuedoubt", {}).get("all", {})
        print(f"  {name} gtboxes dd MAE {mae}", flush=True)

    csv_f.close()

    # Dedicated latency pass: full detect+depth+fuse, after warm-up, 40 frames, median of 1 timed pass.
    lat_frames = eval_ids[:40]
    dd_lat, nv_lat, stage = [], [], {"detect": [], "depth": [], "lanes": [], "fuse": []}
    for fid in lat_frames:
        image = cv2.imread(image_path(kitti, fid))
        t0 = time.perf_counter()
        dets = detector.detect(image)
        _ = naive.run_detections(dets, image.shape[1])
        t1 = time.perf_counter()
        res = smart.run(image, dets=None)
        t2 = time.perf_counter()
        nv_lat.append((t1 - t0) * 1000.0)
        dd_lat.append((t2 - t0) * 1000.0)
        for k in stage:
            if k in res.latency_ms:
                stage[k].append(res.latency_ms[k])

    hardware = {
        "cpu": platform.processor() or "unknown",
        "machine": platform.machine(),
        "python": platform.python_version(),
        "platform": platform.platform(),
        "cpu_count": os.cpu_count(),
    }
    try:
        with open("/proc/cpuinfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("model name"):
                    hardware["cpu"] = line.split(":", 1)[1].strip()
                    break
    except OSError:
        pass

    results = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "dataset": "KITTI object detection training split (real images, real 3D labels)",
        "dataset_license": "CC BY-NC-SA 3.0",
        "split": "Chen et al. train/val lists from second.pytorch ImageSets",
        "seed": args.seed,
        "calib_frame_ids": calib_ids,
        "eval_frame_ids": eval_ids,
        "stress_frame_ids": stress_ids,
        "fixed_camera": {"fx": cam.fx, "fy": cam.fy, "cx": cam.cx, "cy": cam.cy, "height_m": cam.height_m},
        "height_source": "median KITTI bottom-centre Y of vehicles on the calibration frames",
        "conformal": {"alpha": bands.alpha, "edges": bands.edges, "half_widths_m": bands.half_widths, "global_half_width_m": bands.global_half_width},
        "doubt_threshold": doubt_thr,
        "doubt_threshold_rule": "70th percentile of per-vehicle doubt on calibration matches",
        "fcw_rule": {
            "assumed_speed_mps": 13.9,
            "ttc_warn_s": 2.0,
            "range_warn_m": RANGE_WARN_M,
            "needed_if": "GT Z < range_warn_m and the GT box centre is inside the same ego-lane image corridor used by both systems",
            "cuedoubt_policy": "confident WARN only if doubt is below the calibration threshold; otherwise LOW_CONFIDENCE",
            "note": "KITTI object frames are not a continuous video; TTC uses assumed ego speed and range, not measured closing speed.",
        },
        "calibration_matches": int(calib_doubts.size),
        "conditions": conditions,
        "latency": {
            "frames": len(lat_frames),
            "naive_detect_plus_ground_ms": latency_stats(nv_lat),
            "cuedoubt_full_ms": latency_stats(dd_lat),
            "cuedoubt_stages_ms": {k: latency_stats(v) for k, v in stage.items()},
        },
        "hardware": hardware,
        "models": {
            "detector": "YOLOX-Nano ONNX 416, Apache-2.0, COCO car/bus/truck",
            "depth": "Depth Anything V2 Metric Small, Virtual KITTI, ONNX 518, Apache-2.0",
        },
    }
    out_json = os.path.join(args.out, "benchmark-results.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(f"Wrote {out_json}", flush=True)
    print(f"Wrote {per_object_path}", flush=True)


if __name__ == "__main__":
    main()
