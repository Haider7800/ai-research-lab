"""Depth Anything V2 Metric Small (Virtual KITTI), ONNX CPU inference."""

from __future__ import annotations

import cv2
import numpy as np
import onnxruntime as ort

_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


class MetricDepth:
    def __init__(self, model_path: str, input_size: int = 518):
        self.session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.input_size = input_size

    def infer(self, image_bgr: np.ndarray) -> np.ndarray:
        h, w = image_bgr.shape[:2]
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        resized = cv2.resize(rgb, (self.input_size, self.input_size), interpolation=cv2.INTER_CUBIC)
        x = resized.astype(np.float32) / 255.0
        x = (x - _MEAN) / _STD
        x = x.transpose(2, 0, 1)[None]
        depth = self.session.run(None, {self.input_name: x})[0]
        depth = np.squeeze(depth).astype(np.float32)
        depth = cv2.resize(depth, (w, h), interpolation=cv2.INTER_LINEAR)
        return depth


def sample_vehicle_depth(depth: np.ndarray, bbox: tuple[float, float, float, float]) -> float | None:
    """Median metric depth in the lower-centre of the box, near the road contact."""
    h, w = depth.shape[:2]
    x1, y1, x2, y2 = bbox
    bw, bh = x2 - x1, y2 - y1
    if bw < 4 or bh < 4:
        return None
    xa = int(np.clip(x1 + 0.30 * bw, 0, w - 1))
    xb = int(np.clip(x1 + 0.70 * bw, 0, w - 1))
    ya = int(np.clip(y1 + 0.55 * bh, 0, h - 1))
    yb = int(np.clip(y2 - 0.05 * bh, 0, h - 1))
    if xb <= xa or yb <= ya:
        return None
    patch = depth[ya : yb + 1, xa : xb + 1]
    vals = patch[np.isfinite(patch) & (patch > 0.5) & (patch < 120.0)]
    if vals.size < 8:
        return None
    return float(np.median(vals))
