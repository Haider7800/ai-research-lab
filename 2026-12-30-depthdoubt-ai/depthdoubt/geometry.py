"""Pinhole ground-plane geometry and pitch recovery.

Camera coordinates follow KITTI: X right, Y down, Z forward.
Pitch is positive when the camera looks down. The ground plane is Y = camera_height.
"""

from __future__ import annotations

import math

import numpy as np

from .types import CameraModel


def rot_x(pitch_rad: float) -> np.ndarray:
    """Camera-to-vehicle rotation for positive pitch (looking down)."""
    c, s = math.cos(pitch_rad), math.sin(pitch_rad)
    return np.array([[1.0, 0.0, 0.0], [0.0, c, s], [0.0, -s, c]], dtype=np.float64)


def camera_ray(u: float, v: float, cam: CameraModel) -> np.ndarray:
    return np.array([(u - cam.cx) / cam.fx, (v - cam.cy) / cam.fy, 1.0], dtype=np.float64)


def ray_to_vehicle(ray_cam: np.ndarray, pitch_rad: float) -> np.ndarray:
    """Rotate a camera ray into a level vehicle frame (Y down, Z forward)."""
    c, s = math.cos(pitch_rad), math.sin(pitch_rad)
    x, y, z = float(ray_cam[0]), float(ray_cam[1]), float(ray_cam[2])
    # Camera pitched down by `pitch_rad`: optical axis gains a +Y component.
    y_v = y * c + z * s
    z_v = -y * s + z * c
    return np.array([x, y_v, z_v], dtype=np.float64)


def horizon_row(cam: CameraModel, pitch_rad: float | None = None) -> float:
    pitch = cam.pitch_rad if pitch_rad is None else pitch_rad
    return cam.cy - cam.fy * math.tan(pitch)


def pitch_from_horizon(cam: CameraModel, horizon_v: float) -> float:
    return math.atan((cam.cy - horizon_v) / cam.fy)


def ground_distance(
    u: float,
    v: float,
    cam: CameraModel,
    pitch_rad: float | None = None,
    camera_height_m: float | None = None,
) -> float | None:
    """Longitudinal ground-plane distance of pixel (u, v), or None if above the horizon."""
    pitch = cam.pitch_rad if pitch_rad is None else pitch_rad
    height = cam.camera_height_m if camera_height_m is None else camera_height_m
    ray_v = ray_to_vehicle(camera_ray(u, v, cam), pitch)
    if ray_v[1] <= 1e-6:
        return None
    t = height / ray_v[1]
    z = t * ray_v[2]
    if not math.isfinite(z) or z <= 0.3 or z > 200.0:
        return None
    return float(z)


def ground_bev(
    u: float,
    v: float,
    cam: CameraModel,
    pitch_rad: float | None = None,
    camera_height_m: float | None = None,
) -> tuple[float, float] | None:
    pitch = cam.pitch_rad if pitch_rad is None else pitch_rad
    height = cam.camera_height_m if camera_height_m is None else camera_height_m
    ray_v = ray_to_vehicle(camera_ray(u, v, cam), pitch)
    if ray_v[1] <= 1e-6:
        return None
    t = height / ray_v[1]
    x, z = t * ray_v[0], t * ray_v[2]
    if not (math.isfinite(x) and math.isfinite(z)) or z <= 0.3 or z > 200.0:
        return None
    return float(x), float(z)


def size_prior_distance(box_w: float, box_h: float, cls: str, cam: CameraModel) -> tuple[float | None, float | None]:
    from .types import CLASS_DIMS

    dims = CLASS_DIMS.get(cls, CLASS_DIMS["car"])
    height_m, width_m, _length = dims
    z_h = (cam.fy * height_m / box_h) if box_h > 2 else None
    z_w = (cam.fx * width_m / box_w) if box_w > 2 else None
    if z_h is not None and (z_h <= 0.3 or z_h > 200):
        z_h = None
    if z_w is not None and (z_w <= 0.3 or z_w > 200):
        z_w = None
    return z_h, z_w


def pitch_homography(cam: CameraModel, delta_pitch_rad: float) -> np.ndarray:
    """Homography that re-renders the image as if the camera pitched by delta."""
    k = cam.K
    r = rot_x(delta_pitch_rad)
    return k @ r @ np.linalg.inv(k)


def warp_points(H: np.ndarray, pts: np.ndarray) -> np.ndarray:
    ones = np.ones((pts.shape[0], 1), dtype=np.float64)
    hom = np.hstack([pts.astype(np.float64), ones])
    proj = (H @ hom.T).T
    proj = proj[:, :2] / proj[:, 2:3]
    return proj


def project_ground(x: float, z: float, cam: CameraModel, pitch_rad: float | None = None) -> tuple[float, float] | None:
    """Project a ground point (X, Z) in the level vehicle frame into the image."""
    pitch = cam.pitch_rad if pitch_rad is None else pitch_rad
    if z <= 0.3:
        return None
    # Vehicle-frame point relative to camera: (X, height, Z)
    y = cam.camera_height_m
    c, s = math.cos(pitch), math.sin(pitch)
    # Inverse of ray_to_vehicle: vehicle -> camera
    y_c = y * c - z * s
    z_c = y * s + z * c
    x_c = x
    if z_c <= 1e-6:
        return None
    u = cam.fx * (x_c / z_c) + cam.cx
    v = cam.fy * (y_c / z_c) + cam.cy
    return float(u), float(v)
