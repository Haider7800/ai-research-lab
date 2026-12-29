"""Naive fixed-calibration baseline and the CueDoubt multi-cue pipeline."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .depth import MetricDepth, sample_vehicle_depth
from .detect import CLASS_HEIGHT_M, Detection, YoloXDetector
from .fcw import cuedoubt_warning, in_ego_lane_box, naive_warning
from .fusion import ConformalBands, CueSet, FusedDistance, fuse_cues
from .geometry import Camera, ground_distance, size_distance
from .lanes import VanishingPoint, estimate_vanishing_point


@dataclass
class VehicleEstimate:
    detection: Detection
    z_m: float | None
    doubt: float
    band_lo: float | None
    band_hi: float | None
    cues: dict[str, float] = field(default_factory=dict)
    warning: str = "CLEAR"
    warning_confident: bool = True
    ttc_s: float | None = None
    in_ego_lane: bool = False


@dataclass
class FrameResult:
    vehicles: list[VehicleEstimate]
    horizon_v: float
    vp: VanishingPoint | None
    camera: Camera
    latency_ms: dict[str, float] = field(default_factory=dict)


class NaivePipeline:
    """Fixed calibration, flat road, horizon at the principal point, size unused."""

    def __init__(self, camera: Camera):
        self.camera = camera
        self.horizon_v = camera.cy

    def estimate_box(self, det: Detection, image_w: int) -> VehicleEstimate:
        z = ground_distance(self.camera, det.contact[1], self.horizon_v)
        lane = in_ego_lane_box(det.bbox, image_w)
        warn = naive_warning(z, lane)
        # Naive system always claims a tight ±8% band and zero doubt.
        band_lo = None if z is None else z * 0.92
        band_hi = None if z is None else z * 1.08
        return VehicleEstimate(
            detection=det,
            z_m=z,
            doubt=0.0,
            band_lo=band_lo,
            band_hi=band_hi,
            cues={"ground": z} if z is not None else {},
            warning=warn.state,
            warning_confident=warn.confident,
            ttc_s=warn.ttc_s,
            in_ego_lane=lane,
        )

    def run_detections(self, dets: list[Detection], image_w: int) -> FrameResult:
        vehicles = [self.estimate_box(d, image_w) for d in dets]
        return FrameResult(vehicles=vehicles, horizon_v=self.horizon_v, vp=None, camera=self.camera)


class CueDoubtPipeline:
    def __init__(
        self,
        camera: Camera,
        detector: YoloXDetector | None = None,
        depth_model: MetricDepth | None = None,
        bands: ConformalBands | None = None,
        doubt_thr: float = 0.35,
    ):
        self.camera = camera
        self.detector = detector
        self.depth_model = depth_model
        self.bands = bands
        self.doubt_thr = doubt_thr

    def _cues_for(
        self,
        det: Detection,
        image: np.ndarray,
        horizon_v: float,
        vp_quality: float,
        depth_map: np.ndarray | None,
    ) -> FusedDistance | None:
        h, w = image.shape[:2]
        x1, y1, x2, y2 = det.bbox
        truncated = y2 >= h - 3 or y1 <= 2 or x1 <= 2 or x2 >= w - 3
        contact_ok = y2 < h - 2 and y2 > horizon_v + 2

        z_ground = ground_distance(self.camera, det.contact[1], horizon_v) if contact_ok else None
        real_h = CLASS_HEIGHT_M.get(det.cls, 1.52)
        z_size = None if truncated else size_distance(self.camera, det.height_px, real_h)
        z_depth = sample_vehicle_depth(depth_map, det.bbox) if depth_map is not None else None

        cues = CueSet(
            ground=z_ground,
            size=z_size,
            depth=z_depth,
            ground_w=(0.55 + 0.45 * vp_quality) if z_ground is not None else 0.0,
            size_w=0.70 if z_size is not None else 0.0,
            depth_w=0.85 if z_depth is not None else 0.0,
        )
        fused = fuse_cues(cues, vp_quality=vp_quality, truncated=truncated)
        if fused is None:
            return None
        if self.bands is not None:
            fused = self.bands.apply(fused)
        else:
            # Uncalibrated fallback band from the doubt score itself.
            hw = max(1.5, fused.doubt * fused.z_m)
            fused.band_lo = max(0.5, fused.z_m - hw)
            fused.band_hi = fused.z_m + hw
        return fused

    def run(self, image: np.ndarray, dets: list[Detection] | None = None) -> FrameResult:
        import time

        t0 = time.perf_counter()
        if dets is None:
            if self.detector is None:
                raise RuntimeError("detector required when dets is None")
            dets = self.detector.detect(image)
        t1 = time.perf_counter()
        depth_map = self.depth_model.infer(image) if self.depth_model is not None else None
        t2 = time.perf_counter()
        vp = estimate_vanishing_point(image, self.camera)
        horizon = vp.v if vp.ok else self.camera.cy
        vp_quality = vp.quality if vp.ok else 0.0
        t3 = time.perf_counter()
        vehicles: list[VehicleEstimate] = []
        h, w = image.shape[:2]
        for det in dets:
            fused = self._cues_for(det, image, horizon, vp_quality, depth_map)
            lane = in_ego_lane_box(det.bbox, w)
            if fused is None:
                vehicles.append(
                    VehicleEstimate(
                        detection=det,
                        z_m=None,
                        doubt=1.0,
                        band_lo=None,
                        band_hi=None,
                        warning="LOW_CONFIDENCE",
                        warning_confident=False,
                        in_ego_lane=lane,
                    )
                )
                continue
            warn = cuedoubt_warning(fused.z_m, fused.band_lo, fused.doubt, self.doubt_thr, lane)
            vehicles.append(
                VehicleEstimate(
                    detection=det,
                    z_m=fused.z_m,
                    doubt=fused.doubt,
                    band_lo=fused.band_lo,
                    band_hi=fused.band_hi,
                    cues=fused.cues,
                    warning=warn.state,
                    warning_confident=warn.confident,
                    ttc_s=warn.ttc_s,
                    in_ego_lane=lane,
                )
            )
        t4 = time.perf_counter()
        return FrameResult(
            vehicles=vehicles,
            horizon_v=horizon,
            vp=vp,
            camera=self.camera,
            latency_ms={
                "detect": (t1 - t0) * 1000.0,
                "depth": (t2 - t1) * 1000.0,
                "lanes": (t3 - t2) * 1000.0,
                "fuse": (t4 - t3) * 1000.0,
                "total": (t4 - t0) * 1000.0,
            },
        )
