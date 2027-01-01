# CueDoubt AI — Single-Camera Distance That Knows When It Is Wrong

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-a9a0a909-9d49-5a8b-af30-180eed6ef3e6
- **Showcase visual:** `cuedoubt_showcase.png`

A single dashcam can draw boxes, a bird’s-eye view, and a forward-collision warning. The usual demo does that with one fixed calibration and a flat-road assumption, and it rarely says how wrong the metres are. **CueDoubt AI** estimates each vehicle’s range from three independent monocular cues, fuses them, and turns their disagreement into a per-vehicle **self-doubt** score and a calibrated distance band. When the cues disagree, the system widens the band and refuses a confident time-to-collision.

The naive baseline is the fixed-calibration flat-ground method: one camera matrix, horizon at the principal point, distance from the bottom of the box.

![Naive vs CueDoubt on a +3° pitch stress frame](cuedoubt_showcase.png)

## Why the fixed homography fails

- **Pitch is not constant.** Braking, bumps, and a camera that was never re-calibrated move the horizon. A 3° pitch error turns a 25 m contact into a range that is off by tens of metres if the horizon stays frozen. The geometry self-check in `scripts/geometry_selfcheck.py` recovers the true range once the horizon is known, and shows the frozen-horizon error on the same synthetic contact.
- **The road is not always the calibration plane.** A longitudinal slope moves the contact row. A vanishing point estimated from lane-like edges tracks that plane better than a stored horizon.
- **A confident wrong TTC is worse than a refused one.** If the box bottom is truncated, the lanes are gone, or the size cue and the depth cue disagree, a single number still looks precise.

## Method

CueDoubt does **not** use the per-frame KITTI calibration at test time. Both systems share one fixed camera, fit on the calibration split only:

- median `P2` intrinsics of the 80 calibration frames
- camera height = median KITTI bottom-centre `Y` of vehicles on those same frames (**1.770 m**)

1. **Detect vehicles** with YOLOX-Nano (COCO car / bus / truck), ONNX, 416 px.
2. **Cue A — ground plane with a live horizon.** Hough segments in the road band vote for a vanishing point. Horizon row `v_h` gives `Z = fy * H / (v_bottom - v_h)`. If the vote is weak, the horizon falls back to `cy` and doubt rises.
3. **Cue B — known-height prior.** `Z = fy * H_class / box_height`, with published typical heights (car 1.52 m, truck 3.00 m, bus 3.20 m), not the KITTI label dimensions. Truncated boxes drop this cue.
4. **Cue C — metric monocular depth.** Depth Anything V2 Metric Small, Virtual KITTI head, ONNX 518. The cue is the median depth in the lower centre of the box.
5. **Fuse and doubt.** If the vanishing point is locked, the ground cue leads and the other cues refine it only when they agree within 28%. Disagreement, a weak vanishing point, and truncation raise the doubt score.
6. **Calibrated band.** Split-conformal half-widths are fit on 156 matched vehicles from the calibration frames, in three doubt bins, target coverage 90%.
7. **Warning.** Naive always emits a confident TTC from its range, assuming 13.9 m/s and a 2.0 s threshold (27.8 m). CueDoubt emits a confident warning only when doubt is below the calibration threshold (70th percentile of calibration doubt, **0.344**). Otherwise the state is `LOW_CONFIDENCE`.

KITTI object frames are still images, not a continuous clip, so TTC here is range divided by that assumed speed. It is not a measured closing speed.

## Data

**Real data.** KITTI 3D object detection training split: left colour images, 3D labels, and calibration. Distance ground truth is the label’s camera-frame `Z` of the bottom centre.

- Source: `https://s3.eu-central-1.amazonaws.com/avg-kitti/` (images, labels, calib)
- License: CC BY-NC-SA 3.0. Dataset files are **not** committed.
- Split lists: Chen et al. train/val IDs from `second.pytorch` (`splits/chen_train.txt` 3,711 IDs, `splits/chen_val.txt` 3,768 IDs)
- This run: seed `20261230`, **80** train frames for calibration, **160** val frames for the clean test, **60** of those val frames for each stress condition

Stress conditions are applied to the real frames, and the 3D labels are transformed with the same geometry:

- camera pitch **+3°** and **−3°** (braking / bump)
- road slope **+3°** via a ground-plane homography
- degraded lane cues: road band blurred and flattened, vehicle pixels restored so the stress hits the vanishing point

## Measured results

All numbers below are from `results/benchmark-results.json` and `results/per_object.csv`, produced by `scripts/benchmark.py` on this VM. Distance is metres of absolute error against KITTI `Z`. A match is IoU ≥ 0.5. The raw files keep the run label `depthdoubt` for the new system; that label is CueDoubt. A fresh benchmark run writes the label `cuedoubt`.

This folder is separate from `2026-12-30-depthdoubt-ai/`, which is a different live demo. CueDoubt is the run that actually executed the metric depth model and reports those measurements.

Hardware: Intel(R) Xeon(R) Processor, 4 cores, no GPU, Linux x86_64, Python 3.12.3. Generated 2026-12-29 22:06 UTC.

YOLOX-Nano recall at IoU 0.5 on the 160 clean val frames: **0.513** (366 matched / 714 GT vehicles). The GT-box rows score distance with the detector turned off.

### Clean val, YOLO matches (n = 366)

| Range | n | Naive MAE | CueDoubt MAE | Naive AbsRel | CueDoubt AbsRel |
|---|---:|---:|---:|---:|---:|
| 0–15 m | 155 | 1.513 | 1.251 | 0.224 | 0.152 |
| 15–30 m | 142 | 3.265 | 2.968 | 0.149 | 0.136 |
| 30–50 m | 64 | 5.227 | 5.083 | 0.143 | 0.140 |
| 50+ m | 5 | 21.837 | 15.394 | 0.375 | 0.268 |
| **All** | **366** | **3.120** | **2.781** | **0.183** | **0.145** |

Clean val, GT boxes (n = 707): Naive MAE **5.713**, CueDoubt MAE **4.639**. AbsRel **0.202** vs **0.157**.

### Stress tests, YOLO matches

| Condition | n | Naive MAE | CueDoubt MAE | Naive AbsRel | CueDoubt AbsRel | VP locked |
|---|---:|---:|---:|---:|---:|---:|
| Pitch +3° | 107 | 23.628 | 11.943 | 1.030 | 0.540 | 0.667 |
| Pitch −3° | 123 | 9.744 | 5.362 | 0.398 | 0.235 | 0.600 |
| Slope +3° | 110 | 25.491 | 12.401 | 1.103 | 0.548 | 0.700 |
| Lanes degraded | 182 | 3.798 | 4.450 | 0.165 | 0.192 | 0.050 |

Pitch +3°, GT boxes (n = 175): Naive MAE **29.256**, CueDoubt **12.941**.  
Slope +3°, GT boxes (n = 167): Naive MAE **31.785**, CueDoubt **13.190**.

On the clean set the gain is modest. Under pitch and slope the frozen horizon is the failure, and the live horizon cuts the error roughly in half. Mean error is pulled up by frames where the vanishing point does not lock: pitch +3° YOLO median absolute error is **2.450 m** for CueDoubt vs **11.902 m** for Naive, while the means are 11.943 and 23.628.

### Does the doubt score track the error?

| Condition | Pearson(doubt, \|err\|) | Spearman | AUROC \|err\| > 3 m | AUROC AbsRel > 0.20 | MAE high-doubt half | MAE low-doubt half |
|---|---:|---:|---:|---:|---:|---:|
| Clean YOLO | 0.111 | −0.006 | 0.529 | 0.663 | 3.069 | 2.492 |
| Pitch +3° YOLO | 0.699 | 0.604 | 0.804 | 0.872 | 20.803 | 2.916 |
| Pitch −3° YOLO | 0.643 | 0.528 | 0.745 | 0.829 | 8.019 | 2.663 |
| Slope +3° YOLO | 0.677 | 0.587 | 0.778 | 0.812 | 22.125 | 2.678 |
| Lanes degraded YOLO | 0.252 | 0.128 | 0.592 | 0.621 | 6.131 | 2.770 |

On clean KITTI the doubt score is a weak ranker of error (AUROC 0.529 at 3 m). On the pitch and slope stresses it separates the large errors: the high-doubt half has several times the MAE of the low-doubt half.

Conformal bands, clean YOLO: coverage **0.899** (target 0.90), mean width **13.767 m**. The naive ±8% band covers only **0.306** of the same matches, mean width **2.903 m**. Under pitch +3° the CueDoubt band covers **0.720** and the naive band covers **0.093**. The 90% calibration does not survive that shift.

Calibration half-widths: **6.091 m**, **6.091 m**, **10.197 m** for doubt edges 0.166, 0.335, 1.698.

### Forward-collision warning, YOLO matches

Needed = GT `Z` < 27.8 m and the GT box centre is in the ego-lane corridor. A miss is a needed warning that did not get a confident `WARN`. CueDoubt misses include `LOW_CONFIDENCE` abstentions.

| Condition | Needed | Naive false confident | CueDoubt false confident | Naive missed | CueDoubt missed | CueDoubt low-confidence on needed |
|---|---:|---:|---:|---:|---:|---:|
| Clean | 100 | 19 | 9 | 7 | 15 | 10 |
| Pitch +3° | 43 | 0 | 4 | 31 | 27 | 25 |
| Pitch −3° | 41 | 31 | 2 | 0 | 26 | 24 |
| Slope +3° | 43 | 0 | 4 | 31 | 22 | 20 |
| Lanes degraded | 47 | 9 | 9 | 2 | 8 | 8 |

On pitch −3° the naive system underestimates range and fires **31** false confident warnings; CueDoubt fires **2**, and **24** of the 26 needed cases it does not confidently warn are marked low-confidence. The cost is missed confident warnings. On pitch +3° the naive system overestimates range and misses **31** of 43 needed warnings.

### Latency

40 clean val frames, after detector and depth warm-up. Naive time is detect + fixed ground-plane range. CueDoubt time is detect + depth + lanes + fuse.

| Pipeline | avg ms | p50 | p95 | p99 |
|---|---:|---:|---:|---:|
| Naive | 16.822 | 16.563 | 21.994 | 23.560 |
| CueDoubt detect | 11.629 | 10.491 | 15.415 | 17.809 |
| CueDoubt depth | 341.809 | 340.925 | 354.958 | 361.193 |
| CueDoubt lanes | 8.815 | 8.476 | 12.421 | 13.429 |
| CueDoubt fuse | 0.424 | 0.354 | 1.010 | 1.060 |
| **CueDoubt full** | **379.517** | **378.973** | **391.303** | **397.606** |

Depth is about 90% of the frame time. This CPU path is about 2.6 frames/s, not a 30 fps dashcam loop.

## How to run

```bash
cd 2026-12-30-cuedoubt-ai
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
bash scripts/download_kitti.sh
bash scripts/download_models.sh
python scripts/geometry_selfcheck.py
python scripts/benchmark.py
python scripts/make_showcase.py
```

CLI on one image, a folder, or a video:

```bash
python -m cuedoubt.cli --source /path/to/video.mp4 --out cuedoubt_out --height 1.77
python -m cuedoubt.cli --source /path/to/frames --calib /path/to/calib.txt --out cuedoubt_out
```

Browser demo (playback of precomputed KITTI outputs, not live inference):

```bash
python3 -m http.server 8080
# open http://127.0.0.1:8080/demo/
```

The page draws boxes, bands, doubt, and a bird’s-eye view from `demo/playback.json`. KITTI pixels are not bundled. Use the file picker to overlay a local frame if you downloaded the images. If `playback.json` is missing, run `scripts/make_showcase.py` after the benchmark.

## Honest limits

- The clean-set gain over the fixed ground plane is small (MAE 2.781 m vs 3.120 m on YOLO matches). KITTI val is mostly the calibration regime the naive method assumes.
- Vanishing-point lock rate is 0.744 on clean val frames and 0.050 after lane degradation. When the lock fails, CueDoubt falls back toward the naive horizon, and on the lane-stress YOLO matches its MAE is **worse** than naive (4.450 vs 3.798). Doubt still ranks those errors better than chance (AUROC 0.592 at 3 m), but it does not repair them.
- Pitch and slope means stay high because unlocked frames keep large errors. Medians are much lower than means.
- Conformal coverage is 0.899 on clean YOLO matches and falls to 0.720 under +3° pitch. The band is calibrated on clean calibration frames, not on the stress distribution.
- YOLOX-Nano at 416 px misses about half of the KITTI vehicles at IoU 0.5, especially small and distant ones. GT-box rows are the geometry score; YOLO rows are the deployed score.
- The size prior uses class heights, not instance heights. The depth model is the small Virtual KITTI metric head, run at 518 and resized back.
- TTC uses an assumed 13.9 m/s. KITTI object frames have no track ids in this evaluation, so closing speed is not measured.
- No GPU. Full CueDoubt is 379.5 ms/frame on this Xeon. A real-time demo would need a smaller depth model or a GPU.
- Stress warps are controlled perturbations of real images, not recorded braking or hill drives.
- The browser demo plays precomputed results. It does not run YOLOX or the depth model.

## Citations

- Geiger, Lenz, Urtasun. *Are we ready for Autonomous Driving? The KITTI Vision Benchmark Suite.* CVPR 2012. https://www.cvlibs.net/datasets/kitti/ and https://doi.org/10.1109/CVPR.2012.6248074
- Geiger, Lenz, Stiller, Urtasun. *Vision meets Robotics: The KITTI Dataset.* IJRR 2013. https://www.cvlibs.net/datasets/kitti/
- Chen, Kundu, Zhu, Berneshawi, Ma, Fidler, Urtasun. *3D Object Proposals for Accurate Object Class Detection.* NeurIPS 2015. Split lists: https://github.com/traveller59/second.pytorch
- Ge, Liu, Wang, Li, Sun. *YOLOX: Exceeding YOLO Series in 2021.* https://arxiv.org/abs/2107.08430 and https://github.com/Megvii-BaseDetection/YOLOX
- Yang, Kang, Huang, Zhao, Xu, Feng, Zhao. *Depth Anything V2.* 2024. https://arxiv.org/abs/2406.09414
- Metric checkpoint used here: Depth Anything V2 Metric Small, Virtual KITTI, ONNX export https://huggingface.co/k-okada/depth-anything-v2-metric-small-onnx (base model https://huggingface.co/depth-anything/Depth-Anything-V2-Metric-VKITTI-Small)
- Cabon, Murray, Humenberger. *Virtual KITTI 2.* 2020. https://arxiv.org/abs/2001.10773
- Hartley, Zisserman. *Multiple View Geometry in Computer Vision.* Cambridge, 2004. Vanishing points and plane homographies.
- Angelopoulos, Bates. *A Gentle Introduction to Conformal Prediction.* 2021. https://arxiv.org/abs/2107.07511

Built by Hafiz Haider Ali (Hafiz-builds-ai).
