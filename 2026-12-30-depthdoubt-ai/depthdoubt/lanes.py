"""Lane / vanishing-point pitch cue from a single road image."""

from __future__ import annotations

import math

import cv2
import numpy as np

from .geometry import horizon_row, pitch_from_horizon
from .types import CameraModel, LaneCue


def _fit_side(lines: list[tuple[float, float, float, float]], side: str, width: int) -> tuple[float, float] | None:
    """Return (slope dv/du, intercept) in image coordinates for one road side."""
    xs: list[float] = []
    ys: list[float] = []
    mid = width * 0.5
    for x1, y1, x2, y2 in lines:
        if abs(x2 - x1) < 1:
            continue
        slope = (y2 - y1) / (x2 - x1)
        mx = 0.5 * (x1 + x2)
        if side == "left" and mx < mid and slope < -0.25:
            xs.extend([x1, x2])
            ys.extend([y1, y2])
        elif side == "right" and mx > mid and slope > 0.25:
            xs.extend([x1, x2])
            ys.extend([y1, y2])
    if len(xs) < 4:
        return None
    a = np.vstack([np.asarray(xs), np.ones(len(xs))]).T
    slope, intercept = np.linalg.lstsq(a, np.asarray(ys), rcond=None)[0]
    return float(slope), float(intercept)


def estimate_lanes(image_bgr: np.ndarray, cam: CameraModel) -> LaneCue:
    h, w = image_bgr.shape[:2]
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blur, 60, 160)
    roi = np.zeros_like(edges)
    top = int(h * 0.52)
    poly = np.array([[0, h - 1], [w - 1, h - 1], [int(w * 0.62), top], [int(w * 0.38), top]], dtype=np.int32)
    cv2.fillPoly(roi, [poly], 255)
    edges = cv2.bitwise_and(edges, roi)
    raw = cv2.HoughLinesP(edges, 1, np.pi / 180, threshold=40, minLineLength=max(24, w // 18), maxLineGap=18)
    lines: list[tuple[float, float, float, float]] = []
    if raw is not None:
        for item in np.asarray(raw).reshape(-1, 4):
            lines.append((float(item[0]), float(item[1]), float(item[2]), float(item[3])))

    left = _fit_side(lines, "left", w)
    right = _fit_side(lines, "right", w)
    default_h = horizon_row(cam, cam.pitch_rad)
    if left is None or right is None:
        return LaneCue(pitch_rad=cam.pitch_rad, horizon_v=default_h, confidence=0.15 if lines else 0.0)

    # y = m x + b  => intersection
    m1, b1 = left
    m2, b2 = right
    if abs(m1 - m2) < 1e-4:
        return LaneCue(pitch_rad=cam.pitch_rad, horizon_v=default_h, confidence=0.1)
    u_vp = (b2 - b1) / (m1 - m2)
    v_vp = m1 * u_vp + b1
    if not (0.15 * w < u_vp < 0.85 * w and 0.15 * h < v_vp < 0.78 * h):
        return LaneCue(pitch_rad=cam.pitch_rad, horizon_v=default_h, confidence=0.12)

    pitch = pitch_from_horizon(cam, v_vp)
    if pitch < math.radians(-8) or pitch > math.radians(12):
        return LaneCue(pitch_rad=cam.pitch_rad, horizon_v=default_h, confidence=0.16)
    # Confidence grows with supporting segments and a plausible horizon.
    conf = min(1.0, 0.35 + 0.04 * len(lines))
    if abs(v_vp - default_h) > 0.22 * h:
        conf *= 0.5
    left_seg = (0.0, b1, u_vp, v_vp)
    right_seg = (float(w - 1), m2 * (w - 1) + b2, u_vp, v_vp)
    return LaneCue(
        pitch_rad=pitch,
        horizon_v=float(v_vp),
        confidence=float(conf),
        left=left_seg,
        right=right_seg,
        vanishing=(float(u_vp), float(v_vp)),
    )


def degrade_lanes(image_bgr: np.ndarray, mode: str = "fade") -> np.ndarray:
    """Stress transform: wash out lane paint in the lower road band."""
    out = image_bgr.copy()
    h, w = out.shape[:2]
    y0 = int(h * 0.55)
    band = out[y0:, :]
    if mode == "fade":
        blur = cv2.GaussianBlur(band, (21, 21), 0)
        out[y0:, :] = cv2.addWeighted(band, 0.25, blur, 0.75, 0)
    elif mode == "mask":
        mean = band.mean(axis=(0, 1), keepdims=True)
        out[y0:, :] = mean.astype(np.uint8)
    return out
