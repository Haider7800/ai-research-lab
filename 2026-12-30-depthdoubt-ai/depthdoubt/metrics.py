from __future__ import annotations

import math
from collections import defaultdict

import numpy as np


RANGE_BUCKETS = ((0, 15), (15, 30), (30, 50), (50, 80))


def abs_rel(pred: float, gt: float) -> tuple[float, float]:
    err = abs(pred - gt)
    return err, err / max(gt, 1e-3)


def summarize_errors(preds: list[float], gts: list[float]) -> dict:
    if not preds:
        return {"n": 0, "mae": None, "absrel": None, "rmse": None}
    p = np.asarray(preds, dtype=np.float64)
    g = np.asarray(gts, dtype=np.float64)
    err = np.abs(p - g)
    return {
        "n": int(len(p)),
        "mae": float(err.mean()),
        "absrel": float((err / np.maximum(g, 1e-3)).mean()),
        "rmse": float(np.sqrt(np.mean((p - g) ** 2))),
        "median_ae": float(np.median(err)),
    }


def by_bucket(preds: list[float], gts: list[float]) -> dict:
    out = {}
    for lo, hi in RANGE_BUCKETS:
        pp, gg = [], []
        for p, g in zip(preds, gts):
            if lo <= g < hi:
                pp.append(p)
                gg.append(g)
        out[f"{lo}-{hi}m"] = summarize_errors(pp, gg)
    return out


def pearson(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 3:
        return None
    a = np.asarray(xs, dtype=np.float64)
    b = np.asarray(ys, dtype=np.float64)
    if a.std() < 1e-9 or b.std() < 1e-9:
        return None
    return float(np.corrcoef(a, b)[0, 1])


def auroc(scores: list[float], labels: list[int]) -> float | None:
    """AUROC of `scores` ranking positive labels. Mann-Whitney form."""
    pos = [s for s, y in zip(scores, labels) if y == 1]
    neg = [s for s, y in zip(scores, labels) if y == 0]
    if not pos or not neg:
        return None
    total = 0.0
    for p in pos:
        for n in neg:
            if p > n:
                total += 1.0
            elif p == n:
                total += 0.5
    return total / (len(pos) * len(neg))


def coverage(gts: list[float], lows: list[float], highs: list[float]) -> float | None:
    if not gts:
        return None
    hit = sum(1 for g, lo, hi in zip(gts, lows, highs) if lo <= g <= hi)
    return hit / len(gts)


def latency_stats(values: list[float]) -> dict:
    if not values:
        return {"n": 0}
    a = np.asarray(values, dtype=np.float64)
    return {
        "n": int(len(a)),
        "avg": float(a.mean()),
        "p50": float(np.percentile(a, 50)),
        "p95": float(np.percentile(a, 95)),
        "p99": float(np.percentile(a, 99)),
    }


def bucket_table(rows: list[dict], key_pred: str) -> dict:
    preds = [r[key_pred] for r in rows]
    gts = [r["gt_z"] for r in rows]
    return {"overall": summarize_errors(preds, gts), "buckets": by_bucket(preds, gts)}
