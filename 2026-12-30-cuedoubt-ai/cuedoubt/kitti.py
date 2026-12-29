"""KITTI object-detection readers. Dataset files are never committed."""

from __future__ import annotations

import os
from dataclasses import dataclass

from .geometry import Camera, parse_p2

VEHICLE_TYPES = {"Car", "Van", "Truck"}


@dataclass
class KittiObject:
    kind: str
    truncated: float
    occluded: int
    bbox: tuple[float, float, float, float]
    h: float
    w: float
    l: float
    x: float
    y: float
    z: float
    ry: float

    @property
    def distance_m(self) -> float:
        """Camera-frame longitudinal depth, the KITTI Z of the bottom centre."""
        return float(self.z)


def read_labels(path: str, vehicles_only: bool = True) -> list[KittiObject]:
    objs: list[KittiObject] = []
    if not os.path.isfile(path):
        return objs
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            p = line.split()
            if len(p) < 15:
                continue
            kind = p[0]
            if vehicles_only and kind not in VEHICLE_TYPES:
                continue
            z = float(p[13])
            if z <= 0.5:
                continue
            objs.append(
                KittiObject(
                    kind=kind,
                    truncated=float(p[1]),
                    occluded=int(float(p[2])),
                    bbox=(float(p[4]), float(p[5]), float(p[6]), float(p[7])),
                    h=float(p[8]),
                    w=float(p[9]),
                    l=float(p[10]),
                    x=float(p[11]),
                    y=float(p[12]),
                    z=z,
                    ry=float(p[14]),
                )
            )
    return objs


def load_split_ids(path: str) -> list[str]:
    ids = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if s:
                ids.append(f"{int(s):06d}")
    return ids


def frame_paths(root: str, frame_id: str) -> dict[str, str]:
    return {
        "image": os.path.join(root, "training", "image_2", f"{frame_id}.png"),
        "label": os.path.join(root, "training", "label_2", f"{frame_id}.txt"),
        "calib": os.path.join(root, "training", "calib", f"{frame_id}.txt"),
    }


def load_camera(root: str, frame_id: str) -> Camera:
    return parse_p2(frame_paths(root, frame_id)["calib"])


def median_camera(root: str, frame_ids: list[str]) -> Camera:
    cams = [load_camera(root, i) for i in frame_ids]
    fx = sorted(c.fx for c in cams)[len(cams) // 2]
    fy = sorted(c.fy for c in cams)[len(cams) // 2]
    cx = sorted(c.cx for c in cams)[len(cams) // 2]
    cy = sorted(c.cy for c in cams)[len(cams) // 2]
    return Camera(fx=fx, fy=fy, cx=cx, cy=cy)
