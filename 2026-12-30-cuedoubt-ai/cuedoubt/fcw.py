"""Forward-collision warning policies for the naive baseline and CueDoubt."""

from __future__ import annotations

from dataclasses import dataclass


# Still-frame stand-in: KITTI object images are not a continuous video, so the
# warning is a close-range / short-headway rule at an assumed 13.9 m/s (50 km/h).
ASSUMED_SPEED_MPS = 13.9
TTC_WARN_S = 2.0
RANGE_WARN_M = ASSUMED_SPEED_MPS * TTC_WARN_S  # 27.8 m


@dataclass
class WarningDecision:
    state: str  # CLEAR, WARN, LOW_CONFIDENCE
    confident: bool
    ttc_s: float | None
    reason: str


def ttc_from_range(z_m: float, speed_mps: float = ASSUMED_SPEED_MPS) -> float:
    return float(z_m / max(speed_mps, 1e-3))


def naive_warning(z_m: float | None, in_ego_lane: bool) -> WarningDecision:
    if z_m is None or not in_ego_lane:
        return WarningDecision("CLEAR", True, None, "no ego-lane range")
    ttc = ttc_from_range(z_m)
    if ttc < TTC_WARN_S:
        return WarningDecision("WARN", True, ttc, "naive TTC below 2.0 s")
    return WarningDecision("CLEAR", True, ttc, "naive TTC above 2.0 s")


def cuedoubt_warning(
    z_m: float | None,
    band_lo: float | None,
    doubt: float,
    doubt_thr: float,
    in_ego_lane: bool,
) -> WarningDecision:
    if z_m is None or not in_ego_lane:
        return WarningDecision("CLEAR", True, None, "no ego-lane range")
    ttc = ttc_from_range(z_m)
    if doubt >= doubt_thr:
        # Refuse a confident TTC when the cues disagree or the VP is weak.
        return WarningDecision("LOW_CONFIDENCE", False, ttc, "self-doubt above threshold; TTC not trusted")
    if ttc < TTC_WARN_S:
        return WarningDecision("WARN", True, ttc, "fused range inside 2.0 s and doubt is low")
    return WarningDecision("CLEAR", True, ttc, "fused range clear of 2.0 s")


def in_ego_lane_box(bbox: tuple[float, float, float, float], image_w: int) -> bool:
    cx = 0.5 * (bbox[0] + bbox[2])
    return abs(cx - 0.5 * image_w) <= 0.16 * image_w
