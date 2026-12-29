"""Pinhole road renderer with exact ground-truth distances.

Used for slope stress tests and geometry checks. Every reported synthetic
distance is the rendered camera-frame depth, not a guessed label.
"""

from __future__ import annotations

import math

import cv2
import numpy as np

from .geometry import project_ground
from .types import CameraModel, Detection


def default_camera(width: int = 960, height: int = 540) -> CameraModel:
    fx = 0.5 * width / math.tan(math.radians(35))
    return CameraModel(fx=fx, fy=fx, cx=width / 2, cy=height * 0.48, width=width, height=height, camera_height_m=1.45)


def render_scene(
    vehicles: list[dict],
    cam: CameraModel | None = None,
    pitch_rad: float = 0.0,
    slope_rad: float = 0.0,
    fade_lanes: bool = False,
    seed: int = 0,
) -> tuple[np.ndarray, list[dict]]:
    """Render a road. `vehicles` items: cls, x, z, and optional colour.

    slope_rad > 0 means the road rises ahead. Ground contact then sits higher
    in the image than a flat-road model expects, which is the failure mode.
    """
    cam = (cam or default_camera()).copy()
    cam.pitch_rad = pitch_rad
    rng = np.random.default_rng(seed)
    img = np.zeros((cam.height, cam.width, 3), dtype=np.uint8)
    # Sky and roadside.
    img[:] = (168, 132, 78)
    horizon = int(round(cam.cy - cam.fy * math.tan(pitch_rad)))
    horizon = int(np.clip(horizon, 8, cam.height - 8))
    img[:horizon] = (196, 168, 112)
    img[horizon:] = (62, 64, 68)

    def road_point(x: float, z: float) -> tuple[float, float] | None:
        # Rising road: point height relative to camera decreases as z grows.
        y_ground = cam.camera_height_m - math.tan(slope_rad) * z
        # Reuse projector by temporarily treating height as y_ground via a copy.
        local = cam.copy()
        local.camera_height_m = y_ground
        return project_ground(x, z, local, pitch_rad)

    # Lane edges and dashed centre line.
    lane_color = (210, 210, 210) if not fade_lanes else (78, 80, 84)
    for z in np.linspace(6.0, 70.0, 40):
        for x, thick in ((-1.8, 2), (1.8, 2), (0.0, 1)):
            if x == 0.0 and int(z) % 4 >= 2:
                continue
            p = road_point(float(x), float(z))
            if p is None:
                continue
            u, v = int(round(p[0])), int(round(p[1]))
            if 0 <= u < cam.width and 0 <= v < cam.height:
                cv2.circle(img, (u, v), thick, lane_color, -1)

    labels: list[dict] = []
    # Draw far vehicles first.
    ordered = sorted(vehicles, key=lambda v: -float(v["z"]))
    for item in ordered:
        cls = item.get("cls", "car")
        x, z = float(item["x"]), float(item["z"])
        h_m, w_m, _ = {"car": (1.52, 1.80, 4.5), "truck": (2.8, 2.5, 8.0), "bus": (3.2, 2.55, 10.5)}.get(cls, (1.52, 1.8, 4.5))
        y_ground = cam.camera_height_m - math.tan(slope_rad) * z
        local = cam.copy()
        local.camera_height_m = y_ground
        bottom = project_ground(x, z, local, pitch_rad)
        top_local = local.copy()
        top_local.camera_height_m = y_ground - h_m
        top = project_ground(x, z, top_local, pitch_rad)
        if bottom is None or top is None:
            continue
        half_w_px = abs(cam.fx * (w_m / 2) / max(z, 0.5))
        x1 = bottom[0] - half_w_px
        x2 = bottom[0] + half_w_px
        y2 = bottom[1]
        y1 = top[1]
        color = item.get("color") or tuple(int(c) for c in rng.integers(40, 210, size=3))
        cv2.rectangle(img, (int(x1), int(y1)), (int(x2), int(y2)), color, -1)
        cv2.rectangle(img, (int(x1), int(y1)), (int(x2), int(y2)), (20, 20, 20), 1)
        labels.append(
            {
                "cls": cls,
                "x": x,
                "z": z,
                "range_m": float(math.hypot(x, z)),
                "bbox": (float(x1), float(y1), float(x2), float(y2)),
                "detection": Detection(float(x1), float(y1), float(x2), float(y2), 1.0, cls),
            }
        )
    return img, labels
