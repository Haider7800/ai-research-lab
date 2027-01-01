"""Evaluation helpers. All reported numbers must come from these functions on real runs."""

from __future__ import annotations

import numpy as np

from .geometry import iou_xyxy
from .kitti import KittiObject


RANGE_BUCKETS = [(0.0, 15.0), (15.0, 30.0), (30.0, 50.0), (50.0, 1e9)]


def match_detections(dets, gts: list[KittiObject], iou_thr: float = 0.5):
    """Greedy one-to-one matching by IoU. Returns list of (det_index, gt_index, iou)."""
    pairs = []
    for i, det in enumerate(dets):
        box = det.bbox if hasattr(det, "bbox") else det
        for j, gt in enumerate(gts):
            iou = iou_xyxy(box, gt.bbox)
            if iou >= iou_thr:
                pairs.append((iou, i, j))
    pairs.sort(reverse=True)
    used_d, used_g = set(), set()
    matches = []
    for iou, i, j in pairs:
        if i in used_d or j in used_g:
            continue
        used_d.add(i)
        used_g.add(j)
        matches.append((i, j, float(iou)))
    return matches


def bucket_name(z: float) -> str:
    for lo, hi in RANGE_BUCKETS:
        if lo <= z < hi:
            if hi > 1e8:
                return "50+"
            return f"{int(lo)}-{int(hi)}"
    return "50+"


def summarize_errors(gt: np.ndarray, pred: np.ndarray) -> dict:
    gt = np.asarray(gt, dtype=np.float64)
    pred = np.asarray(pred, dtype=np.float64)
    if gt.size == 0:
        return {"n": 0}
    err = pred - gt
    abs_err = np.abs(err)
    rel = abs_err / np.maximum(gt, 1e-3)
    return {
        "n": int(gt.size),
        "mae_m": float(np.mean(abs_err)),
        "rmse_m": float(np.sqrt(np.mean(err ** 2))),
        "absrel": float(np.mean(rel)),
        "median_ae_m": float(np.median(abs_err)),
        "bias_m": float(np.mean(err)),
    }


def by_bucket(gt: np.ndarray, pred: np.ndarray) -> dict:
    out = {}
    gt = np.asarray(gt, dtype=np.float64)
    pred = np.asarray(pred, dtype=np.float64)
    for lo, hi in RANGE_BUCKETS:
        name = "50+" if hi > 1e8 else f"{int(lo)}-{int(hi)}"
        sel = (gt >= lo) & (gt < hi)
        out[name] = summarize_errors(gt[sel], pred[sel])
    out["all"] = summarize_errors(gt, pred)
    return out


def pearson(x: np.ndarray, y: np.ndarray) -> float | None:
    x = np.asarray(x, dtype=np.float64)
    y = np.asarray(y, dtype=np.float64)
    if x.size < 3 or np.std(x) < 1e-12 or np.std(y) < 1e-12:
        return None
    return float(np.corrcoef(x, y)[0, 1])


def spearman(x: np.ndarray, y: np.ndarray) -> float | None:
    x = np.asarray(x, dtype=np.float64)
    y = np.asarray(y, dtype=np.float64)
    if x.size < 3:
        return None
    rx = np.argsort(np.argsort(x)).astype(np.float64)
    ry = np.argsort(np.argsort(y)).astype(np.float64)
    return pearson(rx, ry)


def auroc(scores: np.ndarray, labels: np.ndarray) -> float | None:
    """AUROC for scores ranking positive labels. Mann-Whitney form."""
    scores = np.asarray(scores, dtype=np.float64)
    labels = np.asarray(labels, dtype=np.int32)
    pos = scores[labels == 1]
    neg = scores[labels == 0]
    if pos.size == 0 or neg.size == 0:
        return None
    # Rank-sum; ties get average rank via scipy-free implementation.
    order = np.argsort(scores)
    ranks = np.empty_like(scores, dtype=np.float64)
    ranks[order] = np.arange(1, scores.size + 1, dtype=np.float64)
    # average ties
    sorted_scores = scores[order]
    i = 0
    while i < len(sorted_scores):
        j = i
        while j + 1 < len(sorted_scores) and sorted_scores[j + 1] == sorted_scores[i]:
            j += 1
        if j > i:
            avg = 0.5 * (i + 1 + j + 1)
            ranks[order[i : j + 1]] = avg
        i = j + 1
    sum_pos = float(ranks[labels == 1].sum())
    n_pos, n_neg = float(pos.size), float(neg.size)
    return float((sum_pos - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg))


def coverage(gt: np.ndarray, lo: np.ndarray, hi: np.ndarray) -> dict:
    gt = np.asarray(gt, dtype=np.float64)
    lo = np.asarray(lo, dtype=np.float64)
    hi = np.asarray(hi, dtype=np.float64)
    if gt.size == 0:
        return {"n": 0}
    inside = (gt >= lo) & (gt <= hi)
    width = hi - lo
    return {
        "n": int(gt.size),
        "coverage": float(np.mean(inside)),
        "mean_width_m": float(np.mean(width)),
        "median_width_m": float(np.median(width)),
    }


def latency_stats(values_ms: list[float]) -> dict:
    a = np.asarray(values_ms, dtype=np.float64)
    if a.size == 0:
        return {"n": 0}
    return {
        "n": int(a.size),
        "avg": float(np.mean(a)),
        "p50": float(np.percentile(a, 50)),
        "p95": float(np.percentile(a, 95)),
        "p99": float(np.percentile(a, 99)),
    }
