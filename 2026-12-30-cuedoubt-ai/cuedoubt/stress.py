"""Stress transforms that target known monocular-distance failure modes."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .geometry import (
    Camera,
    apply_homography_xyxy,
    box3d_corners,
    degrade_lanes,
    pitch_homography,
    project_box,
    rotation_x,
    slope_ground_homography,
    transform_point,
    warp_image,
)
from .kitti import KittiObject


@dataclass
class StressedFrame:
    image: np.ndarray
    objects: list[KittiObject]
    camera: Camera
    condition: str


def _copy_obj(obj: KittiObject, bbox, xyz, ry) -> KittiObject:
    return KittiObject(
        kind=obj.kind,
        truncated=obj.truncated,
        occluded=obj.occluded,
        bbox=bbox,
        h=obj.h,
        w=obj.w,
        l=obj.l,
        x=float(xyz[0]),
        y=float(xyz[1]),
        z=float(xyz[2]),
        ry=ry,
    )


def apply_pitch(image: np.ndarray, objects: list[KittiObject], cam: Camera, pitch_deg: float) -> StressedFrame:
    pitch = np.deg2rad(pitch_deg)
    H = pitch_homography(cam, pitch)
    warped = warp_image(image, H)
    R = rotation_x(pitch)
    new_objs: list[KittiObject] = []
    for obj in objects:
        corners = box3d_corners(obj.x, obj.y, obj.z, obj.h, obj.w, obj.l, obj.ry)
        corners_r = R @ corners
        bottom = transform_point(R, np.array([obj.x, obj.y, obj.z], dtype=np.float64))
        if bottom[2] <= 0.5:
            continue
        box = project_box(cam, corners_r)
        if box is None:
            box = apply_homography_xyxy(H, obj.bbox)
        # Pitch about the camera X axis also rotates yaw in the image; keep ry as a label only.
        new_objs.append(_copy_obj(obj, box, bottom, obj.ry))
    return StressedFrame(image=warped, objects=new_objs, camera=cam, condition=f"pitch_{pitch_deg:+.1f}deg")


def apply_slope(image: np.ndarray, objects: list[KittiObject], cam: Camera, slope_deg: float) -> StressedFrame:
    slope = np.deg2rad(slope_deg)
    H = slope_ground_homography(cam, slope)
    warped = warp_image(image, H)
    t = np.tan(slope)
    new_objs: list[KittiObject] = []
    for obj in objects:
        # Bottom centre rides the sloped road; Z (range) stays the evaluation target.
        y_new = obj.y - obj.z * t
        corners = box3d_corners(obj.x, y_new, obj.z, obj.h, obj.w, obj.l, obj.ry)
        box = project_box(cam, corners)
        if box is None:
            box = apply_homography_xyxy(H, obj.bbox)
        new_objs.append(_copy_obj(obj, box, np.array([obj.x, y_new, obj.z]), obj.ry))
    return StressedFrame(image=warped, objects=new_objs, camera=cam, condition=f"slope_{slope_deg:+.1f}deg")


def apply_lane_degrade(image: np.ndarray, objects: list[KittiObject], cam: Camera, seed: int) -> StressedFrame:
    protected = degrade_lanes(image, seed=seed, protect_boxes=[o.bbox for o in objects])
    return StressedFrame(image=protected, objects=objects, camera=cam, condition="lanes_degraded")
