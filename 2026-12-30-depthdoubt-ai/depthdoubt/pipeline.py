"""Naive fixed-calibration baseline and DepthDoubt multi-cue pipeline."""

from __future__ import annotations

import time

import numpy as np

from .fcw import fcw_state, lead_vehicle, naive_fcw_state
from .fuse import fuse_cues
from .geometry import ground_bev, ground_distance, size_prior_distance
from .lanes import estimate_lanes
from .types import CameraModel, CueEstimate, Detection, FrameResult, LaneCue, VehicleEstimate

EGO_HALF_WIDTH_M = 1.7


class NaivePipeline:
    """Fixed camera height and pitch, flat-ground contact point only."""

    def __init__(self, camera: CameraModel):
        self.camera = camera

    def run(self, image_bgr: np.ndarray, detections: list[Detection]) -> FrameResult:
        t0 = time.perf_counter()
        vehicles: list[VehicleEstimate] = []
        for det in detections:
            u, v = det.contact
            z = ground_distance(u, v, self.camera, self.camera.pitch_rad)
            if z is None:
                continue
            bev = ground_bev(u, v, self.camera, self.camera.pitch_rad)
            x = bev[0] if bev else 0.0
            vehicles.append(
                VehicleEstimate(
                    detection=det,
                    naive_m=z,
                    fused_m=z,
                    band_low_m=z,
                    band_high_m=z,
                    doubt=0.0,
                    cues=[CueEstimate("fixed_ground", z, 0.0, True)],
                    bev_x_m=x,
                    bev_z_m=z,
                    in_ego_lane=abs(x) <= EGO_HALF_WIDTH_M,
                    low_confidence=False,
                )
            )
        lead = None
        ego = [v for v in vehicles if v.in_ego_lane]
        if ego:
            lead = min(ego, key=lambda v: v.fused_m)
        state, ttc = naive_fcw_state(None if lead is None else lead.fused_m)
        lane = LaneCue(pitch_rad=self.camera.pitch_rad, horizon_v=self.camera.cy, confidence=1.0)
        dt = (time.perf_counter() - t0) * 1000
        return FrameResult(
            vehicles=vehicles,
            lane=lane,
            camera=self.camera,
            fcw_state=state,
            lead_distance_m=None if lead is None else lead.fused_m,
            lead_ttc_s=ttc,
            frame_doubt=0.0,
            latency_ms={"geometry": dt, "total": dt},
        )


class DepthDoubtPipeline:
    def __init__(self, camera: CameraModel, depth_model=None, band_scale: float = 1.0):
        self.camera = camera
        self.depth_model = depth_model
        self.band_scale = band_scale

    def run(self, image_bgr: np.ndarray, detections: list[Detection]) -> FrameResult:
        t0 = time.perf_counter()
        lane = estimate_lanes(image_bgr, self.camera)
        t_lane = time.perf_counter()
        pitch = lane.pitch_rad if lane.confidence >= 0.28 else self.camera.pitch_rad
        cam = self.camera.copy()
        cam.pitch_rad = pitch

        depth_map = None
        if self.depth_model is not None:
            depth_map = self.depth_model.infer(image_bgr)
        t_depth = time.perf_counter()

        vehicles: list[VehicleEstimate] = []
        for det in detections:
            vehicles.append(self._estimate(det, cam, lane, depth_map))
        t_fuse = time.perf_counter()

        lead = lead_vehicle(vehicles)
        state, ttc = fcw_state(lead, use_doubt=True)
        frame_doubt = float(np.mean([v.doubt for v in vehicles])) if vehicles else (0.0 if lane.confidence > 0.3 else 0.6)
        if lane.confidence < 0.28:
            frame_doubt = max(frame_doubt, 0.45)
        return FrameResult(
            vehicles=vehicles,
            lane=lane,
            camera=cam,
            fcw_state=state,
            lead_distance_m=None if lead is None else lead.fused_m,
            lead_ttc_s=ttc,
            frame_doubt=frame_doubt,
            latency_ms={
                "lanes": (t_lane - t0) * 1000,
                "depth": (t_depth - t_lane) * 1000,
                "fuse": (t_fuse - t_depth) * 1000,
                "total": (t_fuse - t0) * 1000,
            },
            depth_used=depth_map is not None,
        )

    def _estimate(
        self,
        det: Detection,
        cam: CameraModel,
        lane: LaneCue,
        depth_map: np.ndarray | None,
    ) -> VehicleEstimate:
        u, v = det.contact
        z_ground = ground_distance(u, v, cam, cam.pitch_rad)
        z_h, z_w = size_prior_distance(det.width, det.height, det.cls, cam)
        # Rear views: box aspect is taller than wide-ish. Prefer height when the
        # box is not extremely wide (side view), otherwise blend toward width.
        aspect = det.width / det.height
        if z_h is not None and z_w is not None:
            if aspect > 2.2:
                z_size = 0.35 * z_h + 0.65 * z_w
            elif aspect < 0.7:
                z_size = 0.75 * z_h + 0.25 * z_w
            else:
                z_size = 0.6 * z_h + 0.4 * z_w
        else:
            z_size = z_h if z_h is not None else z_w

        cues: list[CueEstimate] = []
        ground_sigma = 0.10 * (z_ground or 20) + (0.8 if lane.confidence < 0.28 else 0.25)
        if det.y2 >= cam.height - 2:
            ground_sigma *= 1.8  # truncated contact
        cues.append(
            CueEstimate(
                "ground",
                float(z_ground) if z_ground is not None else float("nan"),
                ground_sigma,
                z_ground is not None,
                "pitch-updated ground plane",
            )
        )
        size_sigma = 0.16 * (z_size or 20) + 0.6
        if det.score < 0.4:
            size_sigma *= 1.3
        cues.append(
            CueEstimate(
                "size",
                float(z_size) if z_size is not None else float("nan"),
                size_sigma,
                z_size is not None,
                "class size prior",
            )
        )
        if depth_map is not None:
            from .depth import MetricDepth

            z_d = MetricDepth.sample_vehicle(depth_map, det)
            cues.append(
                CueEstimate(
                    "depth",
                    float(z_d) if z_d is not None else float("nan"),
                    0.12 * (z_d or 20) + 0.8,
                    z_d is not None,
                    "metric monocular depth",
                )
            )

        fused, lo, hi, doubt, low = fuse_cues(cues, band_scale=self.band_scale)
        if lane.confidence < 0.28:
            doubt = min(1.0, doubt + 0.12)
            low = True
        naive = ground_distance(u, v, self.camera, self.camera.pitch_rad)
        bev = ground_bev(u, v, cam, cam.pitch_rad)
        if bev is None and fused == fused:
            # Fall back to size-only lateral placement from the box centre ray.
            x = ((det.cx - cam.cx) / cam.fx) * fused
            z = fused
        elif bev is None:
            x, z = 0.0, float("nan")
        else:
            x, z = bev
            # Keep BEV range consistent with the fused estimate when cues disagree.
            if fused == fused and z > 0.3:
                scale = fused / z
                x, z = x * scale, fused
        return VehicleEstimate(
            detection=det,
            naive_m=float(naive) if naive is not None else float("nan"),
            fused_m=float(fused),
            band_low_m=float(lo),
            band_high_m=float(hi),
            doubt=float(doubt),
            cues=cues,
            bev_x_m=float(x),
            bev_z_m=float(z),
            in_ego_lane=abs(x) <= EGO_HALF_WIDTH_M and z == z,
            low_confidence=bool(low),
        )
