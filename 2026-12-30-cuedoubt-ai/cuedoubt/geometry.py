"""Pinhole camera, ground-plane distance, and stress-test warps."""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np


@dataclass
class Camera:
    fx: float
    fy: float
    cx: float
    cy: float
    height_m: float = 1.65

    @property
    def K(self) -> np.ndarray:
        return np.array(
            [[self.fx, 0.0, self.cx], [0.0, self.fy, self.cy], [0.0, 0.0, 1.0]],
            dtype=np.float64,
        )

    def with_height(self, height_m: float) -> "Camera":
        return Camera(self.fx, self.fy, self.cx, self.cy, height_m)


def parse_p2(calib_path: str) -> Camera:
    with open(calib_path, "r", encoding="utf-8") as f:
        for line in f:
            if line.startswith("P2:"):
                vals = [float(x) for x in line.split()[1:]]
                p2 = np.array(vals, dtype=np.float64).reshape(3, 4)
                return Camera(fx=float(p2[0, 0]), fy=float(p2[1, 1]), cx=float(p2[0, 2]), cy=float(p2[1, 2]))
    raise ValueError(f"P2 not found in {calib_path}")


def horizon_from_pitch(cam: Camera, pitch_rad: float) -> float:
    """Image row of the horizon. Positive pitch = camera nose down, horizon moves up."""
    return float(cam.cy - cam.fy * np.tan(pitch_rad))


def pitch_from_horizon(cam: Camera, horizon_v: float) -> float:
    return float(np.arctan((cam.cy - horizon_v) / cam.fy))


def ground_distance(cam: Camera, v_contact: float, horizon_v: float) -> float | None:
    """Longitudinal distance of a ground-contact pixel, flat road, roll-free camera.

    Z = fy * H / (v - v_horizon). Returns None if the contact is on or above the horizon.
    """
    denom = float(v_contact) - float(horizon_v)
    if denom <= 1.0:
        return None
    z = (cam.fy * cam.height_m) / denom
    if not np.isfinite(z) or z <= 0.5 or z > 200.0:
        return None
    return float(z)


def size_distance(cam: Camera, box_h_px: float, real_h_m: float) -> float | None:
    if box_h_px < 4.0 or real_h_m <= 0:
        return None
    z = (cam.fy * real_h_m) / float(box_h_px)
    if not np.isfinite(z) or z <= 0.5 or z > 200.0:
        return None
    return float(z)


def rotation_x(pitch_rad: float) -> np.ndarray:
    """Camera-frame rotation for a pitch change. Positive pitch looks down (KITTI Y is down)."""
    c, s = np.cos(pitch_rad), np.sin(pitch_rad)
    # Y down, Z forward: a downward pitch rotates +Z toward +Y.
    return np.array([[1.0, 0.0, 0.0], [0.0, c, -s], [0.0, s, c]], dtype=np.float64)


def pitch_homography(cam: Camera, pitch_rad: float) -> np.ndarray:
    return cam.K @ rotation_x(pitch_rad) @ np.linalg.inv(cam.K)


def warp_image(image: np.ndarray, H: np.ndarray) -> np.ndarray:
    h, w = image.shape[:2]
    return cv2.warpPerspective(image, H, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def transform_point(R: np.ndarray, xyz: np.ndarray) -> np.ndarray:
    return R @ xyz


def project_point(cam: Camera, xyz: np.ndarray) -> tuple[float, float] | None:
    x, y, z = [float(v) for v in xyz]
    if z <= 0.1:
        return None
    u = cam.fx * x / z + cam.cx
    v = cam.fy * y / z + cam.cy
    return u, v


def box3d_corners(x: float, y: float, z: float, h: float, w: float, l: float, ry: float) -> np.ndarray:
    """KITTI 3D box corners. Location (x, y, z) is the bottom centre; Y is down."""
    x_c = np.array([l / 2, l / 2, -l / 2, -l / 2, l / 2, l / 2, -l / 2, -l / 2])
    y_c = np.array([0, 0, 0, 0, -h, -h, -h, -h])
    z_c = np.array([w / 2, -w / 2, -w / 2, w / 2, w / 2, -w / 2, -w / 2, w / 2])
    c, s = np.cos(ry), np.sin(ry)
    R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], dtype=np.float64)
    corners = R @ np.vstack([x_c, y_c, z_c])
    corners[0, :] += x
    corners[1, :] += y
    corners[2, :] += z
    return corners


def project_box(cam: Camera, corners: np.ndarray) -> tuple[float, float, float, float] | None:
    us, vs = [], []
    for i in range(corners.shape[1]):
        uv = project_point(cam, corners[:, i])
        if uv is None:
            return None
        us.append(uv[0])
        vs.append(uv[1])
    return float(min(us)), float(min(vs)), float(max(us)), float(max(vs))


def slope_ground_homography(cam: Camera, slope_rad: float) -> np.ndarray:
    """Homography that maps a flat road onto a longitudinally sloped road.

    Flat ground point (X, H, Z) moves to (X, H - Z*tan(slope), Z) with Y down.
    The homography is exact for the road plane and approximate for objects above it.
    """
    H = cam.height_m
    t = np.tan(slope_rad)
    # Sample four flat-ground points in front of the camera.
    samples = [(-4.0, 8.0), (4.0, 8.0), (-6.0, 28.0), (6.0, 28.0)]
    src, dst = [], []
    for x, z in samples:
        flat = project_point(cam, np.array([x, H, z]))
        sloped = project_point(cam, np.array([x, H - z * t, z]))
        if flat is None or sloped is None:
            raise RuntimeError("slope sample projected behind the camera")
        src.append(flat)
        dst.append(sloped)
    Hmat, _ = cv2.findHomography(np.array(src, dtype=np.float64), np.array(dst, dtype=np.float64))
    if Hmat is None:
        raise RuntimeError("failed to build slope homography")
    return Hmat


def apply_homography_xyxy(H: np.ndarray, box: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    x1, y1, x2, y2 = box
    pts = np.array([[x1, y1], [x2, y1], [x2, y2], [x1, y2]], dtype=np.float64)
    pts_h = np.hstack([pts, np.ones((4, 1))])
    warped = (H @ pts_h.T).T
    warped = warped[:, :2] / warped[:, 2:3]
    return float(warped[:, 0].min()), float(warped[:, 1].min()), float(warped[:, 0].max()), float(warped[:, 1].max())


def degrade_lanes(image: np.ndarray, seed: int = 0, protect_boxes: list[tuple[float, float, float, float]] | None = None) -> np.ndarray:
    """Wipe lane cues on the road band. Vehicle boxes can be restored so the stress hits the VP cue."""
    rng = np.random.default_rng(seed)
    out = image.copy()
    h, w = out.shape[:2]
    y0 = int(h * 0.48)
    road = out[y0:, :]
    road = cv2.GaussianBlur(road, (0, 0), sigmaX=7.5, sigmaY=7.5)
    road = cv2.addWeighted(road, 0.35, np.full_like(road, int(road.mean())), 0.65, 0)
    noise = rng.integers(0, 28, size=road.shape, dtype=np.uint8)
    road = cv2.add(road, noise)
    out[y0:, :] = road
    if protect_boxes:
        for x1, y1, x2, y2 in protect_boxes:
            xa, ya = max(0, int(x1) - 2), max(0, int(y1) - 2)
            xb, yb = min(w, int(x2) + 2), min(h, int(y2) + 2)
            if xb > xa and yb > ya:
                out[ya:yb, xa:xb] = image[ya:yb, xa:xb]
    return out


def iou_xyxy(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax1, ay1, ax2, ay2 = a
    bx1, by1, bx2, by2 = b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return float(inter / union) if union > 0 else 0.0
