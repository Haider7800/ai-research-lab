# ONNX Runtime CPU INT8 quantization: dynamic vs static & calibration

**Problem:** Teams often drop `quantize_dynamic` onto a CNN expecting a free 4x CPU speedup, or calibrate static INT8 on random tensors when real data is inconvenient. Both shortcuts break in production.

**Source / related research:**
- Nagel et al. (Qualcomm AI Research), *A White Paper on Neural Network Quantization*, https://arxiv.org/abs/2106.08295
- ONNX Runtime Quantization Guide, https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html

## Setup (exact)
- Model: `mobilenetv2-12.onnx` (official ONNX Model Zoo, 13.32 MB FP32, ImageNet-1k)
- Data: Imagenette2-160 (downloaded by `experiment.py`, 10 real ImageNet-1k classes mapped to their exact 1,000-class indices)
- Calibration split: 100 images from `train/` (10 per class, seed 42); random-noise variant uses 100 `N(0, 1)` tensors
- Evaluation split: 500 images from `val/` (50 per class, seed 42), ImageNet resize-256 + center-crop-224
- Runtime: `onnxruntime==1.32.0` (`CPUExecutionProvider`, `intra_op_num_threads=4`, `inter_op_num_threads=1`), 20 warmup + 200 timed single-image runs
- Hardware: 8-core Intel Xeon CPU, 15 GB RAM, no GPU. Full run took ~65 seconds.

## Run
```bash
pip install -r requirements.txt
python experiment.py   # downloads model + data to /tmp/quant-data, writes results.json
python make_chart.py   # writes chart.png
```

## Results (real run, 2026-12-18)
| Variant | Size (MB) | Top-1 | Top-5 | FP32 agreement | Median latency | p95 latency | Median FPS |
|---|---:|---:|---:|---:|---:|---:|---:|
| FP32 baseline | 13.32 | 67.8% | 90.0% | 100.0% | 2.04 ms | 2.58 ms | 489.6 |
| Dynamic INT8 (QUInt8) | 3.43 | 65.0% | 88.8% | 85.6% | 15.17 ms | 16.40 ms | 65.9 |
| Static INT8 (Random noise calib) | 3.43 | 16.6% | 50.8% | 20.4% | 1.36 ms | 1.53 ms | 736.4 |
| Static INT8 (Real calib, MinMax) | 3.43 | 68.0% | 88.0% | 79.0% | 1.36 ms | 1.56 ms | 733.8 |
| Static INT8 (Real calib, Percentile) | 3.43 | 65.6% | 88.6% | 78.8% | 1.37 ms | 1.45 ms | 732.6 |
| Static INT8 (Real calib, Entropy) | 3.43 | 68.0% | 88.0% | 79.0% | 1.42 ms | 1.51 ms | 702.2 |

![chart](chart.png)

## Takeaways
- **Dynamic INT8 made MobileNetV2 7.4x slower on CPU** (2.04 ms -> 15.17 ms), even though the file shrank 3.9x. Computing activation scales on the fly at every depthwise-separable convolution costs more than the INT8 compute saves.
- **Calibrating static INT8 on random noise collapsed Top-1 accuracy by 51.2 points** (67.8% -> 16.6%, 20.4% FP32 agreement), even though latency dropped to 1.36 ms.
- **Static INT8 QDQ with 100 real images** delivered 3.9x smaller size (3.43 MB), 1.5x faster median CPU latency (1.36 ms), and 68.0% Top-1 (matching FP32).
- **Check prediction agreement, not just Top-1:** even when Static INT8 matched FP32 Top-1 (68.0% vs 67.8%), only 79.0% of individual predictions agreed with FP32 (~1 in 5 flipped).

## Limits
- One CNN architecture (MobileNetV2-12) and one x86 CPU (`CPUExecutionProvider`, 4 threads); ARM/edge NPUs, TensorRT, OpenVINO, and transformer models behave differently.
- Evaluated on 500 validation images across 10 ImageNet classes (not all 50,000 ImageNet-1k images).
- Post-training quantization only; did not test Quantization-Aware Training (QAT), per-channel tuning, or mixed-precision selective layer exclusion.
