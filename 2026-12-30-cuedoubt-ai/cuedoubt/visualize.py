"""Overlay drawing for CLI frames and the showcase PNG."""

from __future__ import annotations

import cv2
import numpy as np

from .pipeline import FrameResult


def _color_for(doubt: float, warning: str) -> tuple[int, int, int]:
    if warning == "WARN":
        return (40, 40, 230)
    if warning == "LOW_CONFIDENCE":
        return (0, 180, 255)
    if doubt >= 0.35:
        return (0, 200, 255)
    return (80, 210, 90)


def draw_camera_panel(image: np.ndarray, result: FrameResult, title: str) -> np.ndarray:
    canvas = image.copy()
    h, w = canvas.shape[:2]
    hv = int(round(result.horizon_v))
    cv2.line(canvas, (0, hv), (w, hv), (255, 200, 40), 1, cv2.LINE_AA)
    for veh in result.vehicles:
        x1, y1, x2, y2 = [int(round(v)) for v in veh.detection.bbox]
        color = _color_for(veh.doubt, veh.warning)
        cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2)
        if veh.z_m is None:
            label = "Z ?"
        elif veh.band_lo is not None and veh.band_hi is not None:
            label = f"{veh.z_m:.1f}m [{veh.band_lo:.1f}-{veh.band_hi:.1f}] d={veh.doubt:.2f}"
        else:
            label = f"{veh.z_m:.1f}m"
        cv2.putText(canvas, label, (x1, max(16, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.42, color, 1, cv2.LINE_AA)
        if veh.warning != "CLEAR":
            cv2.putText(canvas, veh.warning, (x1, min(h - 6, y2 + 14)), cv2.FONT_HERSHEY_SIMPLEX, 0.42, color, 1, cv2.LINE_AA)
    cv2.rectangle(canvas, (0, 0), (w, 28), (18, 18, 22), -1)
    cv2.putText(canvas, title, (8, 20), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (240, 240, 240), 1, cv2.LINE_AA)
    return canvas


def draw_bev(result: FrameResult, width: int = 360, height: int = 420, z_max: float = 60.0) -> np.ndarray:
    bev = np.full((height, width, 3), 22, dtype=np.uint8)
    # Ego at bottom centre. Lateral ±8 m, range 0..z_max.
    def to_px(x_m: float, z_m: float) -> tuple[int, int]:
        u = int(width * 0.5 + (x_m / 8.0) * (width * 0.45))
        v = int(height - 24 - (z_m / z_max) * (height - 48))
        return u, v

    cv2.rectangle(bev, (int(width * 0.5 - width * 0.09), 16), (int(width * 0.5 + width * 0.09), height - 16), (40, 40, 48), 1)
    for z in (10, 20, 30, 40, 50):
        _, v = to_px(0, z)
        cv2.line(bev, (20, v), (width - 20, v), (50, 50, 58), 1)
        cv2.putText(bev, f"{z}m", (22, v - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (140, 140, 150), 1, cv2.LINE_AA)
    ego = to_px(0, 0)
    cv2.rectangle(bev, (ego[0] - 8, ego[1] - 14), (ego[0] + 8, ego[1] + 6), (220, 220, 230), -1)
    cam = result.camera
    for veh in result.vehicles:
        if veh.z_m is None:
            continue
        # Lateral from box centre ray at estimated Z.
        u = 0.5 * (veh.detection.bbox[0] + veh.detection.bbox[2])
        x_m = (u - cam.cx) * veh.z_m / cam.fx
        color = _color_for(veh.doubt, veh.warning)
        p = to_px(x_m, veh.z_m)
        cv2.circle(bev, p, 6, color, -1, cv2.LINE_AA)
        if veh.band_lo is not None and veh.band_hi is not None:
            p_lo = to_px(x_m, veh.band_lo)
            p_hi = to_px(x_m, min(veh.band_hi, z_max))
            cv2.line(bev, p_lo, p_hi, color, 2, cv2.LINE_AA)
        cv2.putText(bev, f"{veh.z_m:.0f}", (p[0] + 8, p[1] + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.38, color, 1, cv2.LINE_AA)
    cv2.putText(bev, "Bird's-eye (est.)", (10, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (230, 230, 230), 1, cv2.LINE_AA)
    return bev


def side_by_side(image: np.ndarray, naive: FrameResult, smart: FrameResult) -> np.ndarray:
    left = draw_camera_panel(image, naive, "Naive fixed-calibration ground plane")
    right = draw_camera_panel(image, smart, "CueDoubt  distance band + self-doubt")
    bev_l = draw_bev(naive, width=image.shape[1] // 2, height=280)
    bev_r = draw_bev(smart, width=image.shape[1] // 2, height=280)
    top = np.hstack([left, right])
    bot = np.hstack([bev_l, bev_r])
    if bot.shape[1] != top.shape[1]:
        bot = cv2.resize(bot, (top.shape[1], bot.shape[0]))
    return np.vstack([top, bot])
