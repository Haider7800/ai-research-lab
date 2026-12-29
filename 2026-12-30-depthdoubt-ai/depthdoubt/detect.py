"""PyTorch YOLO detector wrapper (Ultralytics) with an ONNX Runtime path."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from .types import YOLO_TO_CLASS, Detection

VEHICLE_IDS = set(YOLO_TO_CLASS)


class TorchYoloDetector:
    def __init__(self, weights: str = "yolov8n.pt", imgsz: int = 640, conf: float = 0.25, device: str = "cpu"):
        from ultralytics import YOLO

        self.model = YOLO(weights)
        self.imgsz = imgsz
        self.conf = conf
        self.device = device

    def detect(self, image_bgr: np.ndarray) -> list[Detection]:
        results = self.model.predict(
            source=image_bgr,
            imgsz=self.imgsz,
            conf=self.conf,
            device=self.device,
            verbose=False,
            classes=sorted(VEHICLE_IDS),
        )
        out: list[Detection] = []
        if not results:
            return out
        boxes = results[0].boxes
        if boxes is None:
            return out
        xyxy = boxes.xyxy.cpu().numpy()
        scores = boxes.conf.cpu().numpy()
        clss = boxes.cls.cpu().numpy().astype(int)
        for (x1, y1, x2, y2), score, cid in zip(xyxy, scores, clss):
            name = YOLO_TO_CLASS.get(int(cid))
            if name is None:
                continue
            out.append(Detection(float(x1), float(y1), float(x2), float(y2), float(score), name))
        return out


class OnnxYoloDetector:
    """Same vehicle filter, running an exported ONNX graph on CPU via ONNX Runtime."""

    def __init__(self, onnx_path: str | Path, imgsz: int = 640, conf: float = 0.25, iou: float = 0.45):
        import onnxruntime as ort

        self.session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name
        self.imgsz = imgsz
        self.conf = conf
        self.iou = iou

    def detect(self, image_bgr: np.ndarray) -> list[Detection]:
        blob, scale, pad_x, pad_y = letterbox(image_bgr, self.imgsz)
        outputs = self.session.run(None, {self.input_name: blob})
        return decode_yolo(outputs[0], scale, pad_x, pad_y, image_bgr.shape[1], image_bgr.shape[0], self.conf, self.iou)


def letterbox(image_bgr: np.ndarray, imgsz: int) -> tuple[np.ndarray, float, float, float]:
    import cv2

    h, w = image_bgr.shape[:2]
    scale = min(imgsz / h, imgsz / w)
    nh, nw = int(round(h * scale)), int(round(w * scale))
    resized = cv2.resize(image_bgr, (nw, nh), interpolation=cv2.INTER_LINEAR)
    canvas = np.full((imgsz, imgsz, 3), 114, dtype=np.uint8)
    pad_x = (imgsz - nw) / 2
    pad_y = (imgsz - nh) / 2
    top, left = int(round(pad_y - 0.1)), int(round(pad_x - 0.1))
    canvas[top : top + nh, left : left + nw] = resized
    rgb = canvas[:, :, ::-1].astype(np.float32) / 255.0
    blob = np.transpose(rgb, (2, 0, 1))[None]
    return blob, scale, float(left), float(top)


def decode_yolo(
    output: np.ndarray,
    scale: float,
    pad_x: float,
    pad_y: float,
    width: int,
    height: int,
    conf: float,
    iou_thr: float,
) -> list[Detection]:
    pred = np.squeeze(output)
    if pred.ndim != 2:
        return []
    # Ultralytics ONNX is [84, N] or [N, 84]
    if pred.shape[0] < pred.shape[1] and pred.shape[0] <= 84:
        pred = pred.T
    boxes: list[Detection] = []
    for row in pred:
        cls_scores = row[4:]
        cid = int(np.argmax(cls_scores))
        score = float(cls_scores[cid])
        if score < conf or cid not in YOLO_TO_CLASS:
            continue
        cx, cy, bw, bh = [float(v) for v in row[:4]]
        x1 = (cx - bw / 2 - pad_x) / scale
        y1 = (cy - bh / 2 - pad_y) / scale
        x2 = (cx + bw / 2 - pad_x) / scale
        y2 = (cy + bh / 2 - pad_y) / scale
        x1, x2 = max(0.0, x1), min(float(width - 1), x2)
        y1, y2 = max(0.0, y1), min(float(height - 1), y2)
        if x2 - x1 < 2 or y2 - y1 < 2:
            continue
        boxes.append(Detection(x1, y1, x2, y2, score, YOLO_TO_CLASS[cid]))
    return nms(boxes, iou_thr)


def nms(dets: list[Detection], iou_thr: float) -> list[Detection]:
    dets = sorted(dets, key=lambda d: d.score, reverse=True)
    keep: list[Detection] = []
    while dets:
        best = dets.pop(0)
        keep.append(best)
        dets = [d for d in dets if best.iou(d) < iou_thr]
    return keep
