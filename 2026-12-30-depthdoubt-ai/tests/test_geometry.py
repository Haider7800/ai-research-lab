import math

import numpy as np

from depthdoubt.geometry import (
    ground_bev,
    ground_distance,
    horizon_row,
    pitch_from_horizon,
    pitch_homography,
    project_ground,
    size_prior_distance,
    warp_points,
)
from depthdoubt.types import CameraModel


def kitti_like() -> CameraModel:
    return CameraModel(fx=721.5, fy=721.5, cx=609.5, cy=172.8, width=1242, height=375, camera_height_m=1.65)


def test_horizon_moves_up_when_looking_down():
    cam = kitti_like()
    level = horizon_row(cam, 0.0)
    down = horizon_row(cam, math.radians(3))
    assert abs(level - cam.cy) < 1e-6
    assert down < level


def test_pitch_roundtrip_from_horizon():
    cam = kitti_like()
    for deg in (-2.0, 0.0, 1.5, 4.0):
        pitch = math.radians(deg)
        h = horizon_row(cam, pitch)
        rec = pitch_from_horizon(cam, h)
        assert abs(rec - pitch) < 1e-9


def test_ground_distance_matches_projection():
    cam = kitti_like()
    for pitch_deg, z in ((0.0, 12.0), (0.0, 30.0), (2.5, 18.0), (-1.0, 25.0)):
        pitch = math.radians(pitch_deg)
        uv = project_ground(0.4, z, cam, pitch)
        assert uv is not None
        rec = ground_distance(uv[0], uv[1], cam, pitch)
        assert rec is not None
        assert abs(rec - z) < 1e-6
        bev = ground_bev(uv[0], uv[1], cam, pitch)
        assert bev is not None
        assert abs(bev[0] - 0.4) < 1e-6
        assert abs(bev[1] - z) < 1e-6


def test_pixel_above_horizon_has_no_ground_hit():
    cam = kitti_like()
    assert ground_distance(cam.cx, cam.cy - 40, cam, 0.0) is None


def test_fixed_pitch_error_grows_when_camera_nods():
    cam = kitti_like()
    true_pitch = math.radians(3.0)
    z = 20.0
    uv = project_ground(0.0, z, cam, true_pitch)
    assert uv is not None
    wrong = ground_distance(uv[0], uv[1], cam, 0.0)
    right = ground_distance(uv[0], uv[1], cam, true_pitch)
    assert right is not None and abs(right - z) < 1e-6
    assert wrong is not None
    assert abs(wrong - z) > 2.0


def test_size_prior_scales_with_box():
    cam = kitti_like()
    z_h, z_w = size_prior_distance(90, 55, "car", cam)
    assert z_h is not None and z_w is not None
    z_h2, _ = size_prior_distance(45, 27.5, "car", cam)
    assert z_h2 is not None
    assert abs(z_h2 / z_h - 2.0) < 0.05


def test_pitch_homography_matches_reprojection():
    cam = kitti_like()
    z = 16.0
    uv = project_ground(0.2, z, cam, 0.0)
    assert uv is not None
    delta = math.radians(3.0)
    # Homography that maps a level-camera pixel to the pixel seen after pitching down.
    H = pitch_homography(cam, -delta)
    warped = warp_points(H, np.array([[uv[0], uv[1]]], dtype=np.float64))[0]
    expected = project_ground(0.2, z, cam, delta)
    assert expected is not None
    assert abs(warped[0] - expected[0]) < 0.05
    assert abs(warped[1] - expected[1]) < 0.05
