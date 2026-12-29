"""Forward-collision state from fused distance, doubt, and optional closing speed."""

from __future__ import annotations

from .types import VehicleEstimate


WARN_TTC_S = 2.6
WATCH_TTC_S = 4.0
WARN_DIST_M = 8.0
WATCH_DIST_M = 16.0
DOUBT_GATE = 0.38


def lead_vehicle(vehicles: list[VehicleEstimate]) -> VehicleEstimate | None:
    ego = [v for v in vehicles if v.in_ego_lane and v.fused_m == v.fused_m]
    if not ego:
        return None
    return min(ego, key=lambda v: v.fused_m)


def fcw_state(
    lead: VehicleEstimate | None,
    closing_mps: float | None = None,
    *,
    use_doubt: bool = True,
) -> tuple[str, float | None]:
    """Return (state, ttc_seconds).

    States: CLEAR, WATCH, WARN, LOW_CONFIDENCE.
    When use_doubt is True, a close or closing lead with high doubt becomes
    LOW_CONFIDENCE instead of a confident WARN.
    """
    if lead is None:
        return "CLEAR", None
    dist = lead.fused_m
    ttc = None
    if closing_mps is not None and closing_mps > 0.4:
        ttc = dist / closing_mps
    risky = dist <= WARN_DIST_M or (ttc is not None and ttc <= WARN_TTC_S)
    watch = dist <= WATCH_DIST_M or (ttc is not None and ttc <= WATCH_TTC_S)
    if use_doubt and lead.low_confidence and (risky or watch):
        return "LOW_CONFIDENCE", ttc
    if risky:
        return "WARN", ttc
    if watch:
        return "WATCH", ttc
    return "CLEAR", ttc


def naive_fcw_state(distance_m: float | None, closing_mps: float | None = None) -> tuple[str, float | None]:
    if distance_m is None or distance_m != distance_m:
        return "CLEAR", None
    ttc = None
    if closing_mps is not None and closing_mps > 0.4:
        ttc = distance_m / closing_mps
    if distance_m <= WARN_DIST_M or (ttc is not None and ttc <= WARN_TTC_S):
        return "WARN", ttc
    if distance_m <= WATCH_DIST_M or (ttc is not None and ttc <= WATCH_TTC_S):
        return "WATCH", ttc
    return "CLEAR", ttc
