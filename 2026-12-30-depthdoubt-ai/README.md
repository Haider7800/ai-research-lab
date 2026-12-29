# DepthDoubt AI — Live camera-only distance that knows when it is wrong

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-ab7df3a5-91e8-53d3-9230-95bf8a3a175c
- **Showcase visual:** `depthdoubt-ai.png` (KITTI frame 000010, camera pitched +3°)
- **Research demo, not a driving aid.** Not affiliated with any vehicle manufacturer.

A single forward camera can draw boxes, a bird’s-eye view, and a forward-collision warning. The usual shortcut is a fixed camera height, a fixed pitch, and a flat road. That shortcut is confident even when the camera nods under braking, the road rises, or the lane paint disappears.

DepthDoubt keeps the pipeline camera-only and makes the **bird’s-eye view the core representation**. Each vehicle gets two independent monocular distances:

1. **Ground-plane geometry**, with camera pitch re-estimated from lane / vanishing-point cues when those cues are plausible.
2. **A class size prior** from the box height and width (car, van, truck, bus, motorcycle).

The fused distance is an inverse-variance combination. **Cue disagreement is the self-doubt score.** When the cues split, the distance band widens and the warning enters `LOW_CONFIDENCE` instead of a confident wrong alert.

The baseline is the fixed-calibration flat-ground contact point only.

A metric depth network (Depth Anything V2) is wired as an optional third cue in the Python package. It was **not** run in the measured benchmark: this VM is CPU-only, and the live browser path has to stay interactive. Live mode therefore uses the same two geometric cues as the evaluated Python fusion, without the depth network.

## Why the fixed homography fails

- **Pitch:** a 3° nod moves the contact point. A level-camera ground plane then reads the wrong range, and it does not know that it did.
- **Slope:** a rising road lifts the contact point. The flat-ground ray can miss the road entirely.
- **No second opinion:** one cue cannot tell a correct 12 m from a broken 12 m.

## Architecture

```mermaid
flowchart LR
  cam[Camera or video frame] --> yolo[YOLOv8n vehicle detector]
  cam --> lanes[Lane and vanishing-point cue]
  yolo --> ground[Pitch-aware ground plane]
  yolo --> size[Class size prior]
  lanes --> ground
  ground --> fuse[Inverse-variance fusion]
  size --> fuse
  fuse --> doubt[Doubt score and distance band]
  fuse --> bev[Bird's-eye view]
  doubt --> fcw[FCW: CLEAR / WATCH / WARN / LOW_CONFIDENCE]
  bev --> fcw
```

Python (`depthdoubt/`) is the measured reference: PyTorch YOLOv8n, OpenCV lanes, fusion, KITTI evaluation. The browser app runs the same geometry and fusion in TypeScript, with YOLOv8n exported to ONNX and executed by ONNX Runtime Web (WebGPU when a probe inference succeeds, otherwise WASM).

## Live demo

Open the web app. Live mode is the default.

- **Sample clip** starts immediately. It is a 12 s excerpt of a CC0 dashcam recording.
- **Use camera** requests the rear camera on a phone (`facingMode: environment`).
- **Drop a video** plays a local dashcam file.
- Camera setup presets set height and horizontal field of view. Those two numbers set the ground-plane scale. Lane cues may update pitch each frame. If the lane fit is weak or the implied pitch is outside −8° to +12°, the preset pitch is kept and doubt rises.
- The HUD shows each vehicle’s fused metres and band, the bird’s-eye view, the doubt meter, and the collision state.
- **Privacy:** frames stay in the browser. Nothing is uploaded.

**Beat the AI** is the shareable second mode. Eight KITTI frames, real 3D labels. Guess the highlighted car, then see ground truth, the naive estimate, and DepthDoubt’s band. The score card is generated on the device.

The sample clip is a wide fisheye dashcam. Distances on that clip are illustrative. The measured numbers below are from KITTI, not from the sample clip.

## Run locally

```bash
cd 2026-12-30-depthdoubt-ai
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest -q

# KITTI download (CC BY-NC-SA 3.0, not committed)
bash scripts/download_kitti.sh

.venv/bin/python scripts/export_onnx.py --imgsz 640
.venv/bin/python scripts/benchmark.py --max-frames 400 --deploy-runs 15 --deploy-frames 40
.venv/bin/python scripts/prepare_demo.py
.venv/bin/python scripts/render_visual.py --frame 000010

# CLI on a video or image folder
.venv/bin/python scripts/cli.py --source public/sample/dashcam.webm --out /tmp/depthdoubt-out --max-frames 30

npm install
npm run build
npx vite preview --host 127.0.0.1 --port 4173
node scripts/measure_browser.mjs http://127.0.0.1:4173/
```

## Benchmark (measured, `benchmark-results.json`)

Hardware: Intel(R) Xeon(R) Processor, 4 CPUs, Linux, Python 3.12.3, PyTorch CPU. Generated 2026-12-29 22:01 UTC.

Dataset: KITTI object-detection training split, real Velodyne-backed 3D labels. License CC BY-NC-SA 3.0. The first 400 labelled frames were used: 80 calibration, 320 evaluation. A detection matches a KITTI box at IoU ≥ 0.4. Ground-truth distance is KITTI `location.z`. Camera height **1.72 m** is the median KITTI car `y` on the calibration split. Band scale **2.032** was fit on that calibration split so the calibration 80th percentile of `|error| / half-width` equals 1. Evaluation coverage is reported on the held-out frames.

Matched vehicles on clean evaluation frames: **1036**.

### Clean KITTI

| Range | n | Naive MAE (m) | Naive abs rel | DepthDoubt MAE (m) | DepthDoubt abs rel |
|---|---:|---:|---:|---:|---:|
| 0–15 m | 292 | 1.31 | 0.206 | 1.87 | 0.286 |
| 15–30 m | 390 | 3.55 | 0.157 | 4.35 | 0.195 |
| 30–50 m | 286 | 8.82 | 0.228 | 6.60 | 0.173 |
| 50–80 m | 68 | 14.97 | 0.260 | 11.78 | 0.199 |
| **All** | **1036** | **5.123** | **0.197** | **4.757** | **0.212** |

On clean, well-calibrated KITTI the naive median absolute error is **2.483 m**, DepthDoubt **3.018 m**. DepthDoubt wins overall MAE because it cuts the long-range misses; the fixed ground plane is still better inside 30 m when the calibration holds.

Uncertainty on the same 1036 matches: doubt vs absolute error Pearson **0.385**, band coverage **0.799**, AUROC for flagging absolute error > 5 m **0.719**.

### Stress tests

Pitch stress warps the KITTI image with a camera-pitch homography and warps the detector boxes the same way. Ground-truth metres stay the original KITTI depths. Lane stress keeps the boxes and washes out or masks the lower road band. Match counts change under pitch because some warped boxes leave the frame or fall below the IoU gate.

| Condition | n | Naive MAE (m) | Naive abs rel | DepthDoubt MAE (m) | DepthDoubt abs rel | Band coverage | Doubt AUROC (>5 m) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Clean | 1036 | 5.123 | 0.197 | 4.757 | 0.212 | 0.799 | 0.719 |
| Pitch down 3° | 255 | 4.230 | 0.481 | 2.178 | 0.312 | 0.859 | 0.619 |
| Pitch up 2° | 394 | 3.511 | 0.282 | 2.812 | 0.242 | 0.571 | 0.838 |
| Lanes faded | 1036 | 5.123 | 0.197 | 4.257 | 0.193 | 0.724 | 0.624 |
| Lanes masked | 1036 | 5.123 | 0.197 | 3.902 | 0.176 | 0.716 | 0.624 |

Pitch-up coverage fell to **0.571**: the band fit on level calibration frames is too narrow after that warp. That is a measured calibration failure, not a hidden one.

### Road slope — synthetic, exact ground truth

KITTI does not label road grade. Slope is a separate pinhole renderer. Distances are the rendered depths.

| Scene | DepthDoubt n | DepthDoubt MAE (m) | Naive result |
|---|---:|---:|---|
| Flat synthetic | 4 | 0.137 | MAE ≈ 0 on the same 4 cars (oracle boxes and exact camera) |
| Road rises 4° | 4 | 2.956 | 2 cars: contact ray missed the flat-ground model. The other 2: naive MAE **67.453 m** |

### Proximity warning on 320 clean frames

KITTI object frames are not a timed sequence, so this is a distance warning, not a measured time-to-collision. Ground truth “close” means a matched car with `z < 15 m` and `|x| < 2 m`. Live mode estimates TTC from tracked distance change; that TTC was not scored here.

| System | False confident warnings | Missed warnings | Low-confidence frames |
|---|---:|---:|---:|
| Naive | 1 | 9 | 0 |
| DepthDoubt | 0 | 2 | 16 |

DepthDoubt converts some close-frame uncertainty into `LOW_CONFIDENCE` rather than a silent miss or a confident false alarm.

### Python latency

Per evaluation frame, after one detector warm-up. 320 timed frames.

| Stage | avg ms | p50 | p95 | p99 |
|---|---:|---:|---:|---:|
| YOLOv8n PyTorch, imgsz 640 | 17.141 | 16.838 | 19.245 | 22.800 |
| Naive geometry | 0.048 | 0.047 | 0.084 | 0.098 |
| DepthDoubt lanes + fusion | 6.299 | 6.115 | 9.067 | 10.513 |
| End to end | 23.490 | 23.163 | 26.744 | 29.926 |

### Deployment trade-off

Detector only, same CPU. Recall is KITTI car/van/truck boxes with occlusion ≤ 1 and height ≥ 25 px, IoU ≥ 0.5, on 40 evaluation frames (**84** vehicles). Latency is 15 timed runs on the first evaluation frame after warm-up.

| Variant | avg ms | p50 | p95 | KITTI recall |
|---|---:|---:|---:|---:|
| PyTorch YOLOv8n 640 | 16.28 | 16.18 | 16.94 | 70/84 = 0.833 |
| ONNX FP32 640 | 43.02 | 42.88 | 43.98 | 70/84 = 0.833 |
| ONNX INT8 640, dynamic quantization | 73.06 | 72.78 | 74.55 | 69/84 = 0.821 |
| ONNX FP32 320 | 12.73 | 12.51 | 13.50 | 53/84 = 0.631 |

On this CPU, ONNX Runtime FP32 was slower than PyTorch, and dynamic INT8 was slower still, with one extra miss. The 320 px export is the fastest variant measured and the one that loses recall. The browser demo ships the 640 FP32 ONNX graph.

### In-browser live mode

Headless Google Chrome, 1280×900, sample clip, ONNX Runtime Web **WASM** (WebGPU did not produce a usable session in this headless run). After the detector was ready, the page telemetry read:

**2.6 FPS · 382 ms/frame · wasm**

That is the measured live rate on this VM, not a phone measurement. Raw capture: `browser-latency.json`.

## Honest limits

- This is a research demo. It is not a driving aid, not a safety system, and not a production perception stack.
- Clean KITTI inside 30 m still favours the fixed ground plane. DepthDoubt’s measured advantage is overall MAE, far range, pitch warp, lane damage, and refusing a confident warning when cues disagree.
- Pitch-up band coverage was 0.571 after a calibration fit that reached 0.799 on clean frames.
- The lane cue is brittle. On the fisheye sample clip the live UI often keeps the preset pitch.
- The optional Depth Anything V2 metric cue was not executed, so no depth-network accuracy or latency is claimed.
- No real road-slope labels were available. The 4° slope numbers are synthetic.
- KITTI proximity warning is not a closed-loop TTC evaluation.
- Dynamic INT8 did not speed this CPU up.
- Browser FPS was measured in headless Chrome on the VM, WASM only.
- YOLO misses and box-bottom errors flow straight into distance. Matching uses IoU, so detector misses are outside the distance table.
- KITTI images in the game remain CC BY-NC-SA 3.0. See `NOTICE`.

## What I’d do next at scale

Future work, not results:

- Multi-camera fusion with a shared bird’s-eye representation and cross-camera consistency checks.
- A learned occupancy or dense road-surface head, so slope and curb geometry are estimated rather than assumed flat.
- Temporal fusion: tracklets, closing speed, and a TTC that widens when the depth band widens.
- Fleet-scale auto-labeling from offline multi-sensor logs, used only to train and calibrate the camera-only student.
- Proper static INT8 calibration and a measured mobile WebGPU path, with the same recall table on device.

## Citations

- Geiger, Lenz, Urtasun. Are we ready for Autonomous Driving? The KITTI Vision Benchmark Suite. CVPR 2012. https://www.cvlibs.net/datasets/kitti/
- Ultralytics YOLOv8. https://github.com/ultralytics/ultralytics
- Yang et al. Depth Anything V2. https://github.com/DepthAnything/Depth-Anything-V2 (optional cue, not run here)
- ONNX Runtime. https://onnxruntime.ai/
- Hartley and Zisserman. Multiple View Geometry in Computer Vision. Cambridge University Press, 2004. Ground-plane homography and vanishing points.
- Sample clip: Fernost, “Dashcam recording example - Panorama II BlackBox Dashcam daylight”, CC0. https://commons.wikimedia.org/wiki/File:Dashcam_recording_example_-_Panorama_II_BlackBox_Dashcam_daylight.mp4.ogv

Built by Hafiz Haider Ali (Hafiz-builds-ai).
