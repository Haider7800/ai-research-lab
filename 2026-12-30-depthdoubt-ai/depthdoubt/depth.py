"""Optional metric monocular depth cue (Depth Anything V2, outdoor / VKITTI)."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from .types import Detection


class MetricDepth:
    def __init__(self, checkpoint: str | Path | None = None, device: str = "cpu"):
        self.ok = False
        self.model = None
        self.device = device
        self.checkpoint = Path(checkpoint) if checkpoint else None

    def load(self) -> bool:
        if self.ok:
            return True
        try:
            import torch
            from depth_anything_v2.dpt import DepthAnythingV2  # type: ignore
        except Exception:
            return False
        ckpt = self.checkpoint
        if ckpt is None or not ckpt.exists():
            return False
        cfg = {"encoder": "vits", "features": 64, "out_channels": [48, 96, 192, 384], "max_depth": 80}
        model = DepthAnythingV2(**cfg)
        state = torch.load(str(ckpt), map_location="cpu")
        model.load_state_dict(state)
        model.eval()
        self.model = model
        self.ok = True
        return True

    def infer(self, image_bgr: np.ndarray) -> np.ndarray | None:
        if not self.load() or self.model is None:
            return None
        depth = self.model.infer_image(image_bgr)
        return np.asarray(depth, dtype=np.float32)

    @staticmethod
    def sample_vehicle(depth: np.ndarray, det: Detection) -> float | None:
        h, w = depth.shape[:2]
        x1 = int(np.clip(det.x1 + 0.25 * det.width, 0, w - 1))
        x2 = int(np.clip(det.x2 - 0.25 * det.width, 0, w - 1))
        y1 = int(np.clip(det.y1 + 0.55 * det.height, 0, h - 1))
        y2 = int(np.clip(det.y2 - 0.05 * det.height, 0, h - 1))
        if x2 <= x1 or y2 <= y1:
            return None
        patch = depth[y1:y2, x1:x2]
        val = float(np.median(patch))
        if not np.isfinite(val) or val <= 0.5 or val > 120:
            return None
        return val
