"""YOLOX-Nano vehicle detector (Apache-2.0 ONNX, COCO classes)."""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np
import onnxruntime as ort

# COCO ids used as vehicles.
VEHICLE_IDS = {2: "car", 5: "bus", 7: "truck"}
# Published typical heights (metres), not KITTI ground-truth dimensions.
CLASS_HEIGHT_M = {"car": 1.52, "bus": 3.20, "truck": 3.00, "van": 1.90}


@dataclass
class Detection:
    bbox: tuple[float, float, float, float]
    score: float
    cls: str

    @property
    def height_px(self) -> float:
        return float(self.bbox[3] - self.bbox[1])

    @property
    def contact(self) -> tuple[float, float]:
        x1, y1, x2, y2 = self.bbox
        return (0.5 * (x1 + x2), y2)


def _nms(boxes: np.ndarray, scores: np.ndarray, iou_thr: float) -> list[int]:
    if len(boxes) == 0:
        return []
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = np.maximum(0.0, x2 - x1) * np.maximum(0.0, y2 - y1)
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        xx1 = np.maximum(x1[i], x1[order[1:]])
        yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]])
        yy2 = np.minimum(y2[i], y2[order[1:]])
        inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
        iou = inter / (areas[i] + areas[order[1:]] - inter + 1e-9)
        order = order[1:][iou <= iou_thr]
    return keep


def _decode(raw: np.ndarray, input_size: int) -> np.ndarray:
    """YOLOX decode: raw is [N, 85] = xywh offsets, obj, 80 class scores."""
    grids = []
    strides = []
    for stride in (8, 16, 32):
        hsize = input_size // stride
        wsize = input_size // stride
        xv, yv = np.meshgrid(np.arange(wsize), np.arange(hsize))
        grid = np.stack((xv, yv), 2).reshape(-1, 2)
        grids.append(grid)
        strides.append(np.full((grid.shape[0], 1), stride, dtype=np.float32))
    grids = np.concatenate(grids, 0).astype(np.float32)
    strides = np.concatenate(strides, 0)
    out = raw.copy()
    out[:, :2] = (out[:, :2] + grids) * strides
    out[:, 2:4] = np.exp(out[:, 2:4]) * strides
    return out


class YoloXDetector:
    def __init__(self, model_path: str, score_thr: float = 0.35, nms_thr: float = 0.45, input_size: int = 416):
        self.session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.score_thr = score_thr
        self.nms_thr = nms_thr
        self.input_size = input_size

    def detect(self, image_bgr: np.ndarray) -> list[Detection]:
        h, w = image_bgr.shape[:2]
        size = self.input_size
        padded = np.full((size, size, 3), 114, dtype=np.uint8)
        ratio = min(size / h, size / w)
        nh, nw = int(h * ratio), int(w * ratio)
        resized = cv2.resize(image_bgr, (nw, nh), interpolation=cv2.INTER_LINEAR)
        padded[:nh, :nw] = resized
        blob = padded.transpose(2, 0, 1)[None].astype(np.float32)
        raw = self.session.run(None, {self.input_name: blob})[0][0]
        pred = _decode(raw, size)
        boxes_cxcywh = pred[:, :4]
        obj = pred[:, 4:5]
        cls_scores = pred[:, 5:]
        scores_all = obj * cls_scores
        cls_ids = scores_all.argmax(axis=1)
        scores = scores_all.max(axis=1)
        mask = scores >= self.score_thr
        if not np.any(mask):
            return []
        boxes_cxcywh = boxes_cxcywh[mask]
        scores = scores[mask]
        cls_ids = cls_ids[mask]
        xyxy = np.zeros_like(boxes_cxcywh)
        xyxy[:, 0] = boxes_cxcywh[:, 0] - boxes_cxcywh[:, 2] / 2
        xyxy[:, 1] = boxes_cxcywh[:, 1] - boxes_cxcywh[:, 3] / 2
        xyxy[:, 2] = boxes_cxcywh[:, 0] + boxes_cxcywh[:, 2] / 2
        xyxy[:, 3] = boxes_cxcywh[:, 1] + boxes_cxcywh[:, 3] / 2
        xyxy /= ratio
        xyxy[:, 0::2] = np.clip(xyxy[:, 0::2], 0, w - 1)
        xyxy[:, 1::2] = np.clip(xyxy[:, 1::2], 0, h - 1)

        dets: list[Detection] = []
        for cid in np.unique(cls_ids):
            if int(cid) not in VEHICLE_IDS:
                continue
            sel = cls_ids == cid
            keep = _nms(xyxy[sel], scores[sel], self.nms_thr)
            boxes_c = xyxy[sel]
            scores_c = scores[sel]
            for k in keep:
                x1, y1, x2, y2 = [float(v) for v in boxes_c[k]]
                if (x2 - x1) < 8 or (y2 - y1) < 8:
                    continue
                dets.append(Detection(bbox=(x1, y1, x2, y2), score=float(scores_c[k]), cls=VEHICLE_IDS[int(cid)]))
        dets.sort(key=lambda d: d.score, reverse=True)
        return dets
