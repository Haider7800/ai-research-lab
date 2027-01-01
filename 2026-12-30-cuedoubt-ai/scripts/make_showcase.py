#!/usr/bin/env python3
"""Build the showcase PNG and a small browser playback JSON from real KITTI frames."""

from __future__ import annotations

import argparse
import json
import os
import sys

import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

from cuedoubt.depth import MetricDepth
from cuedoubt.detect import YoloXDetector
from cuedoubt.fusion import ConformalBands
from cuedoubt.geometry import Camera
from cuedoubt.kitti import read_labels
from cuedoubt.pipeline import CueDoubtPipeline, NaivePipeline
from cuedoubt.stress import apply_pitch
from cuedoubt.visualize import draw_bev, draw_camera_panel


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kitti", default="/workspace/data/kitti")
    ap.add_argument("--models", default="/workspace/data/models")
    ap.add_argument("--results", default=os.path.join(ROOT, "results", "benchmark-results.json"))
    args = ap.parse_args()

    with open(args.results, "r", encoding="utf-8") as f:
        bench = json.load(f)
    cam_d = bench["fixed_camera"]
    cam = Camera(cam_d["fx"], cam_d["fy"], cam_d["cx"], cam_d["cy"], cam_d["height_m"])
    conf = bench["conformal"]
    bands = ConformalBands(edges=conf["edges"], half_widths=conf["half_widths_m"], alpha=conf["alpha"], global_half_width=conf["global_half_width_m"])
    detector = YoloXDetector(os.path.join(args.models, "yolox_nano.onnx"))
    depth = MetricDepth(os.path.join(args.models, "depth_anything_v2_metric_vkitti_vits_518.onnx"))
    naive = NaivePipeline(cam)
    smart = CueDoubtPipeline(cam, detector, depth, bands=bands, doubt_thr=bench["doubt_threshold"])

    # Search stress frames for a case where naive error is large and CueDoubt doubt is high.
    best = None
    for fid in bench["stress_frame_ids"]:
        image = cv2.imread(os.path.join(args.kitti, "training", "image_2", f"{fid}.png"))
        gts = read_labels(os.path.join(args.kitti, "training", "label_2", f"{fid}.txt"))
        stressed = apply_pitch(image, gts, cam, 3.0)
        dets = detector.detect(stressed.image)
        if not dets:
            continue
        nv = naive.run_detections(dets, stressed.image.shape[1])
        sm = smart.run(stressed.image, dets=dets)
        # Score: max naive abs error among vehicles with a plausible GT nearby in image — use closest GT Z by box bottom.
        score = 0.0
        detail = None
        for v_n, v_s in zip(nv.vehicles, sm.vehicles):
            if v_n.z_m is None or v_s.z_m is None:
                continue
            # nearest GT by bottom-centre pixel
            u, vc = v_n.detection.contact
            best_gt = None
            best_d = 1e9
            for g in stressed.objects:
                gx = 0.5 * (g.bbox[0] + g.bbox[2])
                gy = g.bbox[3]
                d = (gx - u) ** 2 + (gy - vc) ** 2
                if d < best_d:
                    best_d = d
                    best_gt = g
            if best_gt is None or best_d > 80 ** 2:
                continue
            naive_err = abs(v_n.z_m - best_gt.z)
            dd_err = abs(v_s.z_m - best_gt.z)
            cand = naive_err - dd_err + 8.0 * v_s.doubt
            if cand > score:
                score = cand
                detail = (fid, best_gt.z, v_n.z_m, v_s.z_m, v_s.doubt, stressed.image, nv, sm)
        if detail and (best is None or score > best[0]):
            best = (score, detail)

    if best is None:
        raise SystemExit("no showcase frame found")
    _, (fid, gt_z, nz, sz, doubt, image, nv, sm) = best
    from cuedoubt.visualize import draw_bev, draw_camera_panel

    left = draw_camera_panel(image, nv, "Naive fixed-calibration ground plane")
    right = draw_camera_panel(image, sm, "CueDoubt  distance band + self-doubt")
    # Mark the hard vehicle on both camera panels.
    for panel, vehicles, pred in ((left, nv.vehicles, nz), (right, sm.vehicles, sz)):
        best_i, best_d = None, 1e18
        for i, veh in enumerate(vehicles):
            if veh.z_m is None:
                continue
            d = abs(veh.z_m - pred)
            if d < best_d:
                best_d, best_i = d, i
        if best_i is None:
            continue
        x1, y1, x2, y2 = [int(round(v)) for v in vehicles[best_i].detection.bbox]
        cv2.rectangle(panel, (x1 - 3, y1 - 3), (x2 + 3, y2 + 3), (0, 255, 255), 2)
        cv2.putText(panel, f"GT {gt_z:.1f} m", (x1, min(panel.shape[0] - 8, y2 + 28)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 255, 255), 2, cv2.LINE_AA)
    bev_l = draw_bev(nv, width=image.shape[1], height=320, z_max=180.0)
    bev_r = draw_bev(sm, width=image.shape[1], height=320, z_max=180.0)
    panel = np.vstack([np.hstack([left, right]), np.hstack([bev_l, bev_r])])
    cap_h = 72
    canvas = np.full((panel.shape[0] + cap_h, panel.shape[1], 3), 16, dtype=np.uint8)
    canvas[cap_h:] = panel
    line1 = f"CueDoubt AI   |   KITTI {fid}   |   camera pitch +3 deg   |   real 3D label Z = {gt_z:.1f} m"
    line2 = f"Naive {nz:.1f} m     CueDoubt {sz:.1f} m     doubt {doubt:.2f}     yellow box = the hard vehicle"
    cv2.putText(canvas, line1, (12, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (235, 235, 235), 1, cv2.LINE_AA)
    cv2.putText(canvas, line2, (12, 56), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (120, 210, 255), 1, cv2.LINE_AA)
    out_png = os.path.join(ROOT, "cuedoubt_showcase.png")
    cv2.imwrite(out_png, canvas)
    print("wrote", out_png, "frame", fid)

    # Playback for the browser demo: clean frames, precomputed, no dataset images committed.
    playback = {
        "note": "Precomputed CueDoubt outputs on real KITTI val frames. Images are not bundled; the demo draws boxes on a canvas and can overlay a local image if the user selects one.",
        "camera": cam_d,
        "doubt_threshold": bench["doubt_threshold"],
        "frames": [],
    }
    for fid in bench["eval_frame_ids"][:24]:
        image = cv2.imread(os.path.join(args.kitti, "training", "image_2", f"{fid}.png"))
        dets = detector.detect(image)
        nv = naive.run_detections(dets, image.shape[1])
        sm = smart.run(image, dets=dets)
        playback["frames"].append(
            {
                "id": fid,
                "width": int(image.shape[1]),
                "height": int(image.shape[0]),
                "horizon_naive": nv.horizon_v,
                "horizon_cuedoubt": sm.horizon_v,
                "vp_ok": bool(sm.vp.ok) if sm.vp else False,
                "vehicles": [
                    {
                        "bbox": [float(x) for x in s.detection.bbox],
                        "cls": s.detection.cls,
                        "score": s.detection.score,
                        "naive_z": n.z_m,
                        "z": s.z_m,
                        "doubt": s.doubt,
                        "band": [s.band_lo, s.band_hi],
                        "cues": s.cues,
                        "warning": s.warning,
                        "naive_warning": n.warning,
                    }
                    for n, s in zip(nv.vehicles, sm.vehicles)
                ],
            }
        )
    demo_json = os.path.join(ROOT, "demo", "playback.json")
    with open(demo_json, "w", encoding="utf-8") as f:
        json.dump(playback, f)
    print("wrote", demo_json, "frames", len(playback["frames"]))


if __name__ == "__main__":
    main()
