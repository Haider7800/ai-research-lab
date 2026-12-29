#!/usr/bin/env python3
"""Sanity-check ground-plane recovery on synthetic projections. Not a KITTI score."""

from __future__ import annotations

import os
import sys

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT)

from cuedoubt.geometry import Camera, ground_distance, horizon_from_pitch, pitch_from_horizon, project_point, rotation_x


def main():
    cam = Camera(fx=721.5, fy=721.5, cx=609.5, cy=172.8, height_m=1.71)
    # Flat road, pitch 0: contact of a point at Z=25, Y=H.
    uv = project_point(cam, np.array([0.0, cam.height_m, 25.0]))
    z = ground_distance(cam, uv[1], cam.cy)
    assert z is not None and abs(z - 25.0) < 1e-6, z

    pitch = np.deg2rad(3.0)
    R = rotation_x(pitch)
    p = R @ np.array([0.0, cam.height_m, 25.0])
    uv_p = project_point(cam, p)
    horizon = horizon_from_pitch(cam, pitch)
    z_wrong = ground_distance(cam, uv_p[1], cam.cy)
    z_right = ground_distance(cam, uv_p[1], horizon)
    assert z_right is not None and abs(z_right - p[2]) < 0.15, (z_right, p[2])
    rec = pitch_from_horizon(cam, horizon)
    assert abs(rec - pitch) < 1e-9
    print("flat Z recovery", z)
    print("pitched true Z", float(p[2]), "naive", z_wrong, "horizon-aware", z_right)
    print("selfcheck ok")


if __name__ == "__main__":
    main()
