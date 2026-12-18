"""
ONNX Runtime CPU INT8 Quantization Benchmark: MobileNetV2-12 on Imagenette2-160.

Compares FP32 baseline against:
  1. Dynamic INT8 (quantize_dynamic, QUInt8)
  2. Static INT8 QDQ with random-noise calibration (MinMax, 100 random tensors)
  3. Static INT8 QDQ with real-image calibration (MinMax, 100 train images)
  4. Static INT8 QDQ with real-image calibration (Percentile, 100 train images)
  5. Static INT8 QDQ with real-image calibration (Entropy / KL-divergence, 100 train images)

Measures model size (MB), ImageNet-1k Top-1 & Top-5 accuracy on 500 validation images,
Top-1 agreement with FP32, and single-image CPU inference latency (median & p95 ms).
"""

import json
import os
import random
import tarfile
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnxruntime.quantization import (
    CalibrationDataReader,
    CalibrationMethod,
    QuantFormat,
    QuantType,
    quantize_dynamic,
    quantize_static,
)
from onnxruntime.quantization.shape_inference import quant_pre_process
from PIL import Image

MODEL_URL = (
    "https://github.com/onnx/models/raw/main/validated/vision/"
    "classification/mobilenet/model/mobilenetv2-12.onnx"
)
DATA_URL = "https://s3.amazonaws.com/fast-ai-imageclas/imagenette2-160.tgz"

# Exact ImageNet-1k class indices for the 10 Imagenette WordNet synsets
SYNSET_TO_IMAGENET_IDX = {
    "n01440764": 0,    # tench
    "n02102040": 217,  # English springer
    "n02979186": 482,  # cassette player
    "n03000684": 491,  # chain saw
    "n03028079": 497,  # church
    "n03394916": 566,  # French horn
    "n03417042": 569,  # garbage truck
    "n03425413": 571,  # gas pump
    "n03445777": 574,  # golf ball
    "n03888257": 701,  # parachute
}

IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32).reshape(3, 1, 1)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32).reshape(3, 1, 1)

CACHE_DIR = Path(os.environ.get("QUANT_CACHE_DIR", "/tmp/quant-data"))
SEED = 42
CALIB_PER_CLASS = 10   # 100 calibration images total (from train/)
VAL_PER_CLASS = 50     # 500 evaluation images total (from val/)
BENCH_WARMUP = 20
BENCH_RUNS = 200


def ensure_assets():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    model_path = CACHE_DIR / "mobilenetv2-12.onnx"
    if not model_path.exists():
        print(f"Downloading {MODEL_URL}...")
        urllib.request.urlretrieve(MODEL_URL, model_path)

    data_root = CACHE_DIR / "imagenette2-160"
    if not (data_root / "val").exists():
        tgz = CACHE_DIR / "imagenette2-160.tgz"
        if not tgz.exists():
            print(f"Downloading {DATA_URL}...")
            urllib.request.urlretrieve(DATA_URL, tgz)
        with tarfile.open(tgz, "r:gz") as tf:
            tf.extractall(CACHE_DIR)
    return model_path, data_root


def preprocess(img_path: Path) -> np.ndarray:
    img = Image.open(img_path).convert("RGB")
    # Standard ImageNet eval: resize shorter side to 256, center-crop 224x224
    w, h = img.size
    if w < h:
        new_w, new_h = 256, int(round(h * 256 / w))
    else:
        new_w, new_h = int(round(w * 256 / h)), 256
    img = img.resize((new_w, new_h), Image.BILINEAR)
    left = (new_w - 224) // 2
    top = (new_h - 224) // 2
    img = img.crop((left, top, left + 224, top + 224))
    arr = np.asarray(img, dtype=np.float32) / 255.0
    arr = arr.transpose(2, 0, 1)
    arr = (arr - IMAGENET_MEAN) / IMAGENET_STD
    return arr[None, ...]


def sample_split(split_dir: Path, per_class: int, seed: int):
    rng = random.Random(seed)
    items = []
    for synset, idx in sorted(SYNSET_TO_IMAGENET_IDX.items()):
        files = sorted((split_dir / synset).glob("*.JPEG"))
        chosen = rng.sample(files, min(per_class, len(files)))
        for p in chosen:
            items.append((p, idx))
    rng.shuffle(items)
    return items


class ArrayCalibrationReader(CalibrationDataReader):
    def __init__(self, input_name: str, tensors: list[np.ndarray]):
        self.input_name = input_name
        self.tensors = tensors
        self._iter = None

    def get_next(self):
        if self._iter is None:
            self._iter = iter({self.input_name: t} for t in self.tensors)
        return next(self._iter, None)

    def rewind(self):
        self._iter = None


def eval_model(model_path: Path, val_tensors: list[np.ndarray], val_labels: list[int], fp32_preds=None, threads: int = 4):
    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.inter_op_num_threads = 1
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(str(model_path), sess_options=so, providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name

    # Accuracy pass on all 500 validation images
    top1 = 0
    top5 = 0
    preds = []
    for x, y in zip(val_tensors, val_labels):
        logits = sess.run(None, {in_name: x})[0][0]
        top5_idx = np.argpartition(logits, -5)[-5:]
        pred1 = int(np.argmax(logits))
        preds.append(pred1)
        if pred1 == y:
            top1 += 1
        if y in top5_idx:
            top5 += 1

    n = len(val_labels)
    agreement = (
        sum(a == b for a, b in zip(preds, fp32_preds)) / n
        if fp32_preds is not None
        else 1.0
    )

    # Single-image latency benchmark
    for i in range(BENCH_WARMUP):
        sess.run(None, {in_name: val_tensors[i % n]})
    times_ms = []
    for i in range(BENCH_RUNS):
        x = val_tensors[i % n]
        t0 = time.perf_counter()
        sess.run(None, {in_name: x})
        times_ms.append((time.perf_counter() - t0) * 1000.0)

    size_mb = model_path.stat().st_size / (1024 * 1024)
    return {
        "size_mb": round(size_mb, 2),
        "top1_pct": round(100.0 * top1 / n, 2),
        "top5_pct": round(100.0 * top5 / n, 2),
        "fp32_agreement_pct": round(100.0 * agreement, 2),
        "latency_median_ms": round(float(np.median(times_ms)), 2),
        "latency_p95_ms": round(float(np.percentile(times_ms, 95)), 2),
        "fps_median": round(1000.0 / float(np.median(times_ms)), 1),
    }, preds


def main():
    model_path, data_root = ensure_assets()
    out_models = CACHE_DIR / "quantized"
    out_models.mkdir(parents=True, exist_ok=True)

    # Pre-process ONNX graph as recommended by ONNX Runtime docs
    prep_path = out_models / "mobilenetv2-12-prep.onnx"
    quant_pre_process(str(model_path), str(prep_path), skip_symbolic_shape=False)

    m = onnx.load(str(prep_path))
    input_name = m.graph.input[0].name
    print(f"Input tensor: {input_name}")

    calib_items = sample_split(data_root / "train", CALIB_PER_CLASS, SEED)
    val_items = sample_split(data_root / "val", VAL_PER_CLASS, SEED)
    print(f"Loaded {len(calib_items)} calibration images, {len(val_items)} validation images")

    calib_tensors = [preprocess(p) for p, _ in calib_items]
    val_tensors = [preprocess(p) for p, _ in val_items]
    val_labels = [y for _, y in val_items]

    rng = np.random.default_rng(SEED)
    noise_tensors = [rng.normal(0.0, 1.0, size=(1, 3, 224, 224)).astype(np.float32) for _ in range(len(calib_tensors))]

    # 1. Dynamic INT8
    dyn_path = out_models / "mobilenetv2-dynamic-int8.onnx"
    quantize_dynamic(
        model_input=str(prep_path),
        model_output=str(dyn_path),
        weight_type=QuantType.QUInt8,
    )

    # 2. Static INT8 QDQ — random noise calibration (MinMax)
    noise_path = out_models / "mobilenetv2-static-noise-minmax.onnx"
    quantize_static(
        model_input=str(prep_path),
        model_output=str(noise_path),
        calibration_data_reader=ArrayCalibrationReader(input_name, noise_tensors),
        quant_format=QuantFormat.QDQ,
        activation_type=QuantType.QUInt8,
        weight_type=QuantType.QInt8,
        calibrate_method=CalibrationMethod.MinMax,
    )

    # 3. Static INT8 QDQ — real images (MinMax)
    minmax_path = out_models / "mobilenetv2-static-real-minmax.onnx"
    quantize_static(
        model_input=str(prep_path),
        model_output=str(minmax_path),
        calibration_data_reader=ArrayCalibrationReader(input_name, calib_tensors),
        quant_format=QuantFormat.QDQ,
        activation_type=QuantType.QUInt8,
        weight_type=QuantType.QInt8,
        calibrate_method=CalibrationMethod.MinMax,
    )

    # 4. Static INT8 QDQ — real images (Percentile)
    pct_path = out_models / "mobilenetv2-static-real-percentile.onnx"
    quantize_static(
        model_input=str(prep_path),
        model_output=str(pct_path),
        calibration_data_reader=ArrayCalibrationReader(input_name, calib_tensors),
        quant_format=QuantFormat.QDQ,
        activation_type=QuantType.QUInt8,
        weight_type=QuantType.QInt8,
        calibrate_method=CalibrationMethod.Percentile,
    )

    # 5. Static INT8 QDQ — real images (Entropy)
    ent_path = out_models / "mobilenetv2-static-real-entropy.onnx"
    quantize_static(
        model_input=str(prep_path),
        model_output=str(ent_path),
        calibration_data_reader=ArrayCalibrationReader(input_name, calib_tensors),
        quant_format=QuantFormat.QDQ,
        activation_type=QuantType.QUInt8,
        weight_type=QuantType.QInt8,
        calibrate_method=CalibrationMethod.Entropy,
    )

    configs = [
        ("fp32", "FP32 baseline", model_path),
        ("dynamic_int8", "Dynamic INT8 (QUInt8)", dyn_path),
        ("static_noise_minmax", "Static INT8 (Random noise calib)", noise_path),
        ("static_real_minmax", "Static INT8 (Real calib, MinMax)", minmax_path),
        ("static_real_percentile", "Static INT8 (Real calib, Percentile)", pct_path),
        ("static_real_entropy", "Static INT8 (Real calib, Entropy)", ent_path),
    ]

    results = {
        "meta": {
            "model": "mobilenetv2-12.onnx (ONNX Model Zoo)",
            "dataset": "Imagenette2-160 (10 ImageNet-1k classes)",
            "calib_images": len(calib_tensors),
            "val_images": len(val_tensors),
            "bench_runs": BENCH_RUNS,
            "intra_op_threads": 4,
            "onnx_version": onnx.__version__,
            "onnxruntime_version": ort.__version__,
            "seed": SEED,
        },
        "variants": [],
    }

    fp32_preds = None
    for key, label, path in configs:
        metrics, preds = eval_model(path, val_tensors, val_labels, fp32_preds=fp32_preds, threads=4)
        if key == "fp32":
            fp32_preds = preds
        entry = {"key": key, "label": label, **metrics}
        results["variants"].append(entry)
        print(
            f"{label:38s} | {metrics['size_mb']:5.2f} MB | "
            f"Top1 {metrics['top1_pct']:5.2f}% | Top5 {metrics['top5_pct']:5.2f}% | "
            f"Agree {metrics['fp32_agreement_pct']:5.2f}% | "
            f"Med {metrics['latency_median_ms']:5.2f} ms (p95 {metrics['latency_p95_ms']:5.2f} ms)"
        )

    out_json = Path(__file__).resolve().parent / "results.json"
    out_json.write_text(json.dumps(results, indent=2) + "\n")
    print(f"Saved {out_json}")


if __name__ == "__main__":
    main()
