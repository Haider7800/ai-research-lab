"""Cue fusion, self-doubt, and split-conformal distance bands."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass
class CueSet:
    ground: float | None = None
    size: float | None = None
    depth: float | None = None
    ground_w: float = 0.0
    size_w: float = 0.0
    depth_w: float = 0.0

    def items(self) -> list[tuple[str, float, float]]:
        out = []
        if self.ground is not None and self.ground_w > 0:
            out.append(("ground", self.ground, self.ground_w))
        if self.size is not None and self.size_w > 0:
            out.append(("size", self.size, self.size_w))
        if self.depth is not None and self.depth_w > 0:
            out.append(("depth", self.depth, self.depth_w))
        return out


@dataclass
class FusedDistance:
    z_m: float
    doubt: float
    disagreement_m: float
    n_cues: int
    cues: dict[str, float] = field(default_factory=dict)
    band_lo: float | None = None
    band_hi: float | None = None


def fuse_cues(cues: CueSet, vp_quality: float, truncated: bool) -> FusedDistance | None:
    items = cues.items()
    if not items:
        return None
    weights = np.array([w for _, _, w in items], dtype=np.float64)
    values = np.array([z for _, z, _ in items], dtype=np.float64)
    weights = weights / weights.sum()
    z_mean = float(np.sum(weights * values))
    by_name = {name: val for name, val, _ in items}
    # Ground range is the primary cue whenever a contact point exists.
    # A locked vanishing point lets the other cues refine it; a failed VP
    # keeps the fallback horizon estimate and raises doubt instead of
    # letting a blurred size/depth cue drag the range.
    if "ground" in by_name:
        g = by_name["ground"]
        others = [by_name[k] for k in ("size", "depth") if k in by_name]
        agree = [o for o in others if abs(o - g) / max(g, 1e-3) <= 0.28]
        if vp_quality >= 0.25 and agree:
            z = 0.72 * g + 0.28 * float(np.mean(agree))
        elif vp_quality >= 0.25 and others:
            z = float(np.median(values))
        else:
            z = g
    else:
        z = z_mean
    if len(values) == 1:
        disagreement = 0.35 * z  # single cue: treat as moderately uncertain
        rel = 0.35
    else:
        disagreement = float(np.sqrt(np.mean((values - z) ** 2)))
        rel = disagreement / max(z, 1e-3)
    # Extra doubt when the vanishing point is weak or the box is cut off.
    doubt = float(rel + 0.22 * (1.0 - vp_quality) + (0.18 if truncated else 0.0))
    doubt = float(np.clip(doubt, 0.0, 3.0))
    return FusedDistance(
        z_m=z,
        doubt=doubt,
        disagreement_m=disagreement,
        n_cues=len(items),
        cues={name: val for name, val, _ in items},
    )


@dataclass
class ConformalBands:
    """Mondrian split-conformal half-widths, binned by doubt on a calibration split."""

    edges: list[float]
    half_widths: list[float]
    alpha: float
    global_half_width: float

    def half_width(self, doubt: float) -> float:
        for edge, hw in zip(self.edges, self.half_widths):
            if doubt <= edge:
                return hw
        return self.half_widths[-1] if self.half_widths else self.global_half_width

    def apply(self, fused: FusedDistance) -> FusedDistance:
        hw = self.half_width(fused.doubt)
        fused.band_lo = max(0.5, fused.z_m - hw)
        fused.band_hi = fused.z_m + hw
        return fused


def fit_conformal(doubts: np.ndarray, abs_errors: np.ndarray, alpha: float = 0.10, n_bins: int = 3) -> ConformalBands:
    doubts = np.asarray(doubts, dtype=np.float64)
    abs_errors = np.asarray(abs_errors, dtype=np.float64)
    if doubts.size == 0:
        return ConformalBands(edges=[1e9], half_widths=[10.0], alpha=alpha, global_half_width=10.0)
    # Finite-sample split conformal quantile.
    def qhat(errs: np.ndarray) -> float:
        n = len(errs)
        if n == 0:
            return 10.0
        level = min(1.0, np.ceil((n + 1) * (1.0 - alpha)) / n)
        return float(np.quantile(errs, level, method="higher"))

    global_hw = qhat(abs_errors)
    if doubts.size < n_bins * 8:
        return ConformalBands(edges=[1e9], half_widths=[global_hw], alpha=alpha, global_half_width=global_hw)
    qs = np.quantile(doubts, np.linspace(0, 1, n_bins + 1)[1:])
    edges = [float(x) for x in qs]
    half_widths = []
    lo = -np.inf
    for edge in edges:
        sel = (doubts > lo) & (doubts <= edge + 1e-12)
        half_widths.append(qhat(abs_errors[sel]) if np.any(sel) else global_hw)
        lo = edge
    # Enforce non-decreasing width with doubt so higher doubt never gets a tighter band.
    for i in range(1, len(half_widths)):
        half_widths[i] = max(half_widths[i], half_widths[i - 1])
    return ConformalBands(edges=edges, half_widths=half_widths, alpha=alpha, global_half_width=global_hw)
