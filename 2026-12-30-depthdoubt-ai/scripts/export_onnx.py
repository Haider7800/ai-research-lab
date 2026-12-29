#!/usr/bin/env python3
"""Export YOLOv8n to ONNX and write an INT8 dynamically-quantized variant."""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--weights", default="yolov8n.pt")
    p.add_argument("--imgsz", type=int, default=640)
    p.add_argument("--out-dir", default=str(ROOT / "public" / "models"))
    args = p.parse_args()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    from ultralytics import YOLO

    model = YOLO(args.weights)
    exported = model.export(format="onnx", imgsz=args.imgsz, opset=12, simplify=True, dynamic=False)
    exported = Path(exported)
    fp32 = out_dir / f"yolov8n_{args.imgsz}.onnx"
    shutil.copy2(exported, fp32)
    # Browser demo loads the stable name.
    shutil.copy2(exported, out_dir / "yolov8n.onnx")

    from onnxruntime.quantization import QuantType, quantize_dynamic

    int8 = out_dir / f"yolov8n_{args.imgsz}_int8.onnx"
    quantize_dynamic(str(fp32), str(int8), weight_type=QuantType.QUInt8)
    print(f"fp32 {fp32} ({fp32.stat().st_size} bytes)")
    print(f"int8 {int8} ({int8.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
