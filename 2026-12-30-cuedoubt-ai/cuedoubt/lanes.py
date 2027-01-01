"""Vanishing-point estimate from road-band line segments."""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

from .geometry import Camera


@dataclass
class VanishingPoint:
    u: float
    v: float
    quality: float
    n_inliers: int
    ok: bool


def _line_intersection(l1, l2) -> tuple[float, float] | None:
    x1, y1, x2, y2 = l1
    x3, y3, x4, y4 = l2
    den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(den) < 1e-6:
        return None
    px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / den
    py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / den
    return float(px), float(py)


def estimate_vanishing_point(image_bgr: np.ndarray, cam: Camera) -> VanishingPoint:
    h, w = image_bgr.shape[:2]
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    y0 = int(h * 0.42)
    roi = gray[y0:, :]
    roi = cv2.GaussianBlur(roi, (5, 5), 0)
    edges = cv2.Canny(roi, 60, 160)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180.0, threshold=40, minLineLength=36, maxLineGap=12)
    fallback = VanishingPoint(u=cam.cx, v=cam.cy, quality=0.0, n_inliers=0, ok=False)
    if lines is None or len(lines) < 4:
        return fallback

    segs = []
    # OpenCV 4 returns (N, 1, 4); OpenCV 5 may return (N, 4).
    flat = np.asarray(lines).reshape(-1, 4)
    for item in flat:
        x1, y1, x2, y2 = [float(v) for v in item]
        y1 += y0
        y2 += y0
        dx, dy = x2 - x1, y2 - y1
        length = float(np.hypot(dx, dy))
        if length < 36:
            continue
        angle = abs(np.degrees(np.arctan2(dy, dx)))
        # Lane-like: neither horizontal nor perfectly vertical.
        if angle < 18 or angle > 78:
            continue
        segs.append((x1, y1, x2, y2, angle, length))
    if len(segs) < 4:
        return fallback

    left = [s for s in segs if s[0] + s[2] < w]  # rough; refined by slope sign
    # Use slope sign: image y grows downward. Left lane typically rises to the right (negative dy/dx if x increases?).
    left_segs = []
    right_segs = []
    for x1, y1, x2, y2, angle, length in segs:
        dx = x2 - x1
        dy = y2 - y1
        if abs(dx) < 1:
            continue
        slope = dy / dx
        mid_x = 0.5 * (x1 + x2)
        if slope < 0 and mid_x < cam.cx + 40:
            left_segs.append((x1, y1, x2, y2))
        elif slope > 0 and mid_x > cam.cx - 40:
            right_segs.append((x1, y1, x2, y2))

    candidates: list[tuple[float, float]] = []
    pairs_l = left_segs[:18]
    pairs_r = right_segs[:18]
    for a in pairs_l:
        for b in pairs_r:
            hit = _line_intersection(a, b)
            if hit is None:
                continue
            u, v = hit
            if -0.15 * w <= u <= 1.15 * w and 0.15 * h <= v <= 0.72 * h:
                candidates.append((u, v))
    # Also intersect same-side long lines; they still meet at the VP if they are lane-parallel in 3D.
    for group in (pairs_l, pairs_r):
        for i in range(len(group)):
            for j in range(i + 1, len(group)):
                hit = _line_intersection(group[i], group[j])
                if hit is None:
                    continue
                u, v = hit
                if -0.15 * w <= u <= 1.15 * w and 0.15 * h <= v <= 0.72 * h:
                    candidates.append((u, v))

    if len(candidates) < 6:
        return fallback

    pts = np.array(candidates, dtype=np.float64)
    med = np.median(pts, axis=0)
    dist = np.hypot(pts[:, 0] - med[0], pts[:, 1] - med[1])
    inliers = pts[dist < 28.0]
    if len(inliers) < 5:
        return fallback
    u = float(np.median(inliers[:, 0]))
    v = float(np.median(inliers[:, 1]))
    spread = float(np.median(np.hypot(inliers[:, 0] - u, inliers[:, 1] - v)))
    quality = float(np.clip((len(inliers) / 24.0) * (1.0 - spread / 40.0), 0.0, 1.0))
    ok = quality >= 0.18 and abs(u - cam.cx) < 0.28 * w
    if not ok:
        return VanishingPoint(u=cam.cx, v=cam.cy, quality=quality, n_inliers=int(len(inliers)), ok=False)
    return VanishingPoint(u=u, v=v, quality=quality, n_inliers=int(len(inliers)), ok=True)
