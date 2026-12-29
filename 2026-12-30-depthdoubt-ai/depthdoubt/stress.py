"""Image-space stress transforms with unchanged metric ground truth."""

from __future__ import annotations

import math

import cv2
import numpy as np

from .geometry import pitch_homography, warp_points
from .lanes import degrade_lanes
from .types import CameraModel, Detection


def apply_pitch(image: np.ndarray, cam: CameraModel, delta_rad: float) -> np.ndarray:
    # Map level pixels to the view after pitching down by delta.
    H = pitch_homography(cam, -delta_rad)
    return cv2.warpPerspective(image, H, (cam.width, cam.height), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def warp_detection(det: Detection, cam: CameraModel, delta_rad: float) -> Detection:
    H = pitch_homography(cam, -delta_rad)
    corners = np.array([[det.x1, det.y1], [det.x2, det.y1], [det.x2, det.y2], [det.x1, det.y2]], dtype=np.float64)
    warped = warp_points(H, corners)
    x1, y1 = warped.min(axis=0)
    x2, y2 = warped.max(axis=0)
    return Detection(float(x1), float(y1), float(x2), float(y2), det.score, det.cls, det.track_id)


def apply_condition(image: np.ndarray, cam: CameraModel, condition: str) -> np.ndarray:
    if condition == "clean":
        return image
    if condition == "pitch_down_3deg":
        return apply_pitch(image, cam, math.radians(3))
    if condition == "pitch_up_2deg":
        return apply_pitch(image, cam, math.radians(-2))
    if condition == "lanes_faded":
        return degrade_lanes(image, "fade")
    if condition == "lanes_masked":
        return degrade_lanes(image, "mask")
    raise ValueError(condition)
