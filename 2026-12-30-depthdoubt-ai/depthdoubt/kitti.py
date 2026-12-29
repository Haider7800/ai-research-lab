"""KITTI object-detection readers. Dataset files stay under data/ and are not committed."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .types import KITTI_TO_CLASS, CameraModel, Detection


@dataclass
class KittiObject:
    cls: str
    truncated: float
    occluded: int
    bbox: tuple[float, float, float, float]
    height_m: float
    width_m: float
    length_m: float
    x: float
    y: float
    z: float
    yaw: float

    @property
    def range_m(self) -> float:
        return float(np.hypot(self.x, self.z))

    def as_detection(self) -> Detection:
        x1, y1, x2, y2 = self.bbox
        return Detection(x1, y1, x2, y2, 1.0, KITTI_TO_CLASS.get(self.cls, "car"))


def parse_calib(path: Path, image_size: tuple[int, int], camera_height_m: float) -> CameraModel:
    p2 = None
    for line in path.read_text().splitlines():
        if line.startswith("P2:"):
            vals = [float(v) for v in line.split()[1:]]
            p2 = np.array(vals, dtype=np.float64).reshape(3, 4)
    if p2 is None:
        raise ValueError(f"P2 missing in {path}")
    w, h = image_size
    return CameraModel(
        fx=float(p2[0, 0]),
        fy=float(p2[1, 1]),
        cx=float(p2[0, 2]),
        cy=float(p2[1, 2]),
        width=w,
        height=h,
        camera_height_m=camera_height_m,
        pitch_rad=0.0,
    )


def parse_labels(path: Path) -> list[KittiObject]:
    objs: list[KittiObject] = []
    if not path.exists():
        return objs
    for line in path.read_text().splitlines():
        parts = line.split()
        if len(parts) < 15:
            continue
        cls = parts[0]
        if cls not in KITTI_TO_CLASS:
            continue
        objs.append(
            KittiObject(
                cls=cls,
                truncated=float(parts[1]),
                occluded=int(float(parts[2])),
                bbox=(float(parts[4]), float(parts[5]), float(parts[6]), float(parts[7])),
                height_m=float(parts[8]),
                width_m=float(parts[9]),
                length_m=float(parts[10]),
                x=float(parts[11]),
                y=float(parts[12]),
                z=float(parts[13]),
                yaw=float(parts[14]),
            )
        )
    return objs


def match_detection(det: Detection, objects: list[KittiObject], iou_thr: float = 0.4) -> KittiObject | None:
    best = None
    best_iou = iou_thr
    for obj in objects:
        iou = det.iou(obj.as_detection())
        if iou > best_iou:
            best_iou = iou
            best = obj
    return best


def list_frames(root: Path) -> list[str]:
    label_dir = root / "training" / "label_2"
    return sorted(p.stem for p in label_dir.glob("*.txt"))


def split_ids(ids: list[str], calib_frac: float = 0.2) -> tuple[list[str], list[str]]:
    """Deterministic split: every 5th frame is calibration, the rest evaluation."""
    calib, ev = [], []
    for i, frame_id in enumerate(ids):
        (calib if i % int(round(1 / calib_frac)) == 0 else ev).append(frame_id)
    return calib, ev
