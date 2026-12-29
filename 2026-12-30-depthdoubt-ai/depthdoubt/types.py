from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

import numpy as np

VehicleClass = Literal["car", "truck", "bus", "motorcycle", "van"]

# Typical outer dimensions in metres (height, width, length). These are class
# priors, not per-instance measurements. KITTI cars cluster near these values.
CLASS_DIMS: dict[str, tuple[float, float, float]] = {
    "car": (1.52, 1.80, 4.50),
    "van": (1.90, 1.95, 5.00),
    "truck": (2.80, 2.50, 8.00),
    "bus": (3.20, 2.55, 10.50),
    "motorcycle": (1.45, 0.80, 2.20),
}

YOLO_TO_CLASS = {
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}

KITTI_TO_CLASS = {
    "Car": "car",
    "Van": "van",
    "Truck": "truck",
    "Tram": "bus",
}


@dataclass
class CameraModel:
    fx: float
    fy: float
    cx: float
    cy: float
    width: int
    height: int
    camera_height_m: float = 1.65
    pitch_rad: float = 0.0  # positive = looking down

    @property
    def K(self) -> np.ndarray:
        return np.array(
            [[self.fx, 0.0, self.cx], [0.0, self.fy, self.cy], [0.0, 0.0, 1.0]],
            dtype=np.float64,
        )

    def copy(self) -> "CameraModel":
        return CameraModel(
            fx=self.fx,
            fy=self.fy,
            cx=self.cx,
            cy=self.cy,
            width=self.width,
            height=self.height,
            camera_height_m=self.camera_height_m,
            pitch_rad=self.pitch_rad,
        )


@dataclass
class Detection:
    x1: float
    y1: float
    x2: float
    y2: float
    score: float
    cls: str
    track_id: int | None = None

    @property
    def width(self) -> float:
        return max(1.0, self.x2 - self.x1)

    @property
    def height(self) -> float:
        return max(1.0, self.y2 - self.y1)

    @property
    def cx(self) -> float:
        return 0.5 * (self.x1 + self.x2)

    @property
    def contact(self) -> tuple[float, float]:
        return (self.cx, self.y2)

    def iou(self, other: "Detection") -> float:
        ix1, iy1 = max(self.x1, other.x1), max(self.y1, other.y1)
        ix2, iy2 = min(self.x2, other.x2), min(self.y2, other.y2)
        iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
        inter = iw * ih
        union = self.width * self.height + other.width * other.height - inter
        return inter / union if union > 0 else 0.0


@dataclass
class CueEstimate:
    name: str
    distance_m: float
    sigma_m: float
    valid: bool
    note: str = ""


@dataclass
class VehicleEstimate:
    detection: Detection
    naive_m: float
    fused_m: float
    band_low_m: float
    band_high_m: float
    doubt: float
    cues: list[CueEstimate]
    bev_x_m: float
    bev_z_m: float
    in_ego_lane: bool
    low_confidence: bool


@dataclass
class LaneCue:
    pitch_rad: float
    horizon_v: float
    confidence: float
    left: tuple[float, float, float, float] | None = None
    right: tuple[float, float, float, float] | None = None
    vanishing: tuple[float, float] | None = None


@dataclass
class FrameResult:
    vehicles: list[VehicleEstimate]
    lane: LaneCue
    camera: CameraModel
    fcw_state: str
    lead_distance_m: float | None
    lead_ttc_s: float | None
    frame_doubt: float
    latency_ms: dict[str, float] = field(default_factory=dict)
    depth_used: bool = False
