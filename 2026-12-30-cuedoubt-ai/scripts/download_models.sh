#!/usr/bin/env bash
# Fetch detector and metric-depth ONNX weights. Not committed.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
DEST="${MODEL_DIR:-$REPO/data/models}"
mkdir -p "$DEST"
YOLOX_URL="https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx"
DEPTH_URL="https://huggingface.co/k-okada/depth-anything-v2-metric-small-onnx/resolve/main/depth_anything_v2_metric_vkitti_vits_518.onnx"
if [[ ! -f "$DEST/yolox_nano.onnx" ]]; then
  wget -O "$DEST/yolox_nano.onnx" "$YOLOX_URL"
fi
if [[ ! -f "$DEST/depth_anything_v2_metric_vkitti_vits_518.onnx" ]]; then
  wget -O "$DEST/depth_anything_v2_metric_vkitti_vits_518.onnx" "$DEPTH_URL"
fi
echo "Models in $DEST"
ls -lh "$DEST/yolox_nano.onnx" "$DEST/depth_anything_v2_metric_vkitti_vits_518.onnx"
