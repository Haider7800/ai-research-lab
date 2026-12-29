"""Cue fusion and disagreement-based self-doubt."""

from __future__ import annotations

import math

from .types import CueEstimate


def fuse_cues(cues: list[CueEstimate], band_scale: float = 1.0) -> tuple[float, float, float, float, bool]:
    """Inverse-variance fusion.

    Returns (fused_m, band_low, band_high, doubt, low_confidence).
    Doubt is the relative spread of valid cues, inflated when fewer than two cues agree.
    """
    valid = [c for c in cues if c.valid and math.isfinite(c.distance_m) and c.distance_m > 0]
    if not valid:
        return (float("nan"), float("nan"), float("nan"), 1.0, True)
    if len(valid) == 1:
        z = valid[0].distance_m
        half = max(valid[0].sigma_m, 0.18 * z) * band_scale
        return (z, max(0.3, z - half), z + half, 0.72, True)

    weights = [1.0 / max(c.sigma_m, 0.15) ** 2 for c in valid]
    wsum = sum(weights)
    fused = sum(w * c.distance_m for w, c in zip(weights, valid)) / wsum
    var = sum(w * (c.distance_m - fused) ** 2 for w, c in zip(weights, valid)) / wsum
    spread = math.sqrt(max(var, 0.0))
    rel = spread / max(fused, 1.0)
    # Also measure max pairwise relative gap so one wild cue cannot hide.
    zs = [c.distance_m for c in valid]
    gap = (max(zs) - min(zs)) / max(fused, 1.0)
    doubt = float(min(1.0, 0.55 * rel + 0.45 * min(gap, 1.5) / 1.5))
    half = max(spread, 0.08 * fused) * (1.0 + 1.4 * doubt) * band_scale
    low = doubt >= 0.38 or gap > 0.35
    return (float(fused), float(max(0.3, fused - half)), float(fused + half), doubt, low)


def doubt_from_pair(a: float, b: float) -> float:
    mid = 0.5 * (a + b)
    if mid <= 0:
        return 1.0
    return float(min(1.0, abs(a - b) / mid))
