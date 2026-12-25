# ZonePulse AI — Real-Time Crowd, Directional Tripwire & Zone Dwell-Time Counter

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-2bf9c0f2-ccfc-50f3-bc26-04ceb8954f48
- **Showcase visual:** /workspace/linkedin-visuals/2026-12-25-zonepulse-ai.png
- **UI screenshot:** /workspace/linkedin-visuals/2026-12-25-zonepulse-ai-ui.png

100% client-side, zero-API-key Computer Vision web app (React + TypeScript + Vite, dark-mode UI). A pure-TypeScript pipeline runs on HTML5 Canvas `ImageData` at **384×216** processing resolution and compares a **Naive Baseline** (fixed frame-difference pixel threshold + unfiltered line crossing + raw pixel-ratio occupancy) side-by-side against **ZonePulse AI**.

## Why the naive counter fails

- **Global lighting flicker:** frame differencing treats a whole-frame brightness jump as motion, flooding the foreground mask.
- **Boundary jitter:** a person pacing on the tripwire flips sides repeatedly, and every sign change is counted.
- **Brief occlusions:** tracks are dropped on the first missed frame, so IDs flicker and fragment.

## Architecture — ZonePulse 4-stage pipeline

1. **Stage 1 — Illumination-compensated background subtraction.** A running exponential background model plus a robust per-frame global gain/offset estimate (median of sampled `cur/bg` ratios, then median residual). Foreground is the residual against the compensated background. Chromatic foreground catches clothing whose luma is close to the floor; darker pixels whose chromaticity still matches the background are suppressed as shadows and are not absorbed into the background. Floor-coloured "ghosts" left where a person stood are slowly absorbed, while chromatic stationary people are frozen so queues are not swallowed by the background.
2. **Stage 2 — Morphological cleanup & connected components.** 3×3 opening then closing, 4-connected component labeling (union-find), and human-scale area plus aspect-ratio gating to reject speckles and elongated shadow fragments.
3. **Stage 3 — Multi-object centroid tracker.** Greedy minimum-cost assignment on constant-velocity predicted positions with a gating distance, tentative-to-confirmed promotion after `minHits = 3`, and coasting for up to `maxMisses = 10` frames before deletion, which carries IDs through brief pillar occlusions.
4. **Stage 4 — Directional tripwire & polygon zone dwell.** Signed side of the tripwire with a hysteresis deadband (±9 px): a crossing is counted only when a confirmed track moves from outside the deadband on one side to outside it on the other. Zones report live occupancy, average and max dwell seconds, and a crowd-density alert at the zone threshold.

Demo Mode renders deterministic seeded synthetic overhead CCTV with ground-truth trajectories for 5 scenarios: Rush-Hour Entry Gate, Boundary-Jitter Hesitation, Lighting Flicker & Cloud Shift, Queue Dwell & Crowd Surge, and Empty Lobby Lighting Flicker (Control). Live Webcam uses `getUserMedia` and falls back to Demo Mode if the camera is unavailable; **Reset Background** restarts both background models.

## Run locally

```bash
cd 2026-12-25-zonepulse-ai
npm install && npm run dev
```

Benchmark:

```bash
npx tsx scripts/benchmark.ts   # warm-up pass + timed runs over all 5 scenarios; writes benchmark-results.json
```

Production preview: `npm run build && npx vite preview --port 4187 --host 127.0.0.1`

## Benchmark (measured, `benchmark-results.json`)

Runtime: Node v24.24.0, Intel(R) Xeon(R) Processor. Generated 2026-12-25 19:38 PKT.

Crossing absolute error = `|predIN − gtIN| + |predOUT − gtOUT|`. Ground-truth crossings use the committed side outside the ±9 px deadband, so pacing inside the deadband is not a crossing. False detections = blobs whose centroid is more than 16 px from every ground-truth person, summed over frames. Occupancy MAE is in people, averaged over frames and the scenario's two zones.

| Scenario | GT IN/OUT | Naive IN/OUT | ZonePulse IN/OUT | Crossing abs. error Naive | Crossing abs. error ZonePulse | False detections Naive | False detections ZonePulse |
|---|---|---|---|---|---|---|---|
| Rush-Hour Entry Gate | 8/4 | 32/12 | 8/4 | 32 | 0 | 2 | 0 |
| Boundary-Jitter Hesitation | 2/2 | 4/5 | 2/2 | 5 | 0 | 8 | 0 |
| Lighting Flicker & Cloud Shift | 5/5 | 20/21 | 5/5 | 31 | 0 | 31 | 4 |
| Queue Dwell & Crowd Surge | 7/2 | 14/9 | 7/2 | 14 | 0 | 13 | 0 |
| Empty Lobby Lighting Flicker (Control) | 0/0 | 0/0 | 0/0 | 0 | 0 | 233 | 3 |
| **Total** | | | | **82** | **0** | **287** | **7** |

| Scenario | Occupancy MAE Naive | Occupancy MAE ZonePulse | ID switches Naive | ID switches ZonePulse | Fragmentation Naive | Fragmentation ZonePulse |
|---|---|---|---|---|---|---|
| Rush-Hour Entry Gate | 0.990 | 0.040 | 237 | 16 | 188 | 8 |
| Boundary-Jitter Hesitation | 0.500 | 0.061 | 291 | 0 | 208 | 0 |
| Lighting Flicker & Cloud Shift | 7.491 | 0.004 | 386 | 11 | 296 | 7 |
| Queue Dwell & Crowd Surge | 1.203 | 0.000 | 395 | 0 | 250 | 0 |
| Empty Lobby Lighting Flicker (Control) | 14.026 | 0.000 | 0 | 0 | 0 | 0 |
| **Mean / total** | **4.842** | **0.021** | **1309** | **27** | **942** | **15** |

### Latency (ms/frame, avg / p50 / p95 / p99) over 2,370 timed frames per pipeline

| Pipeline / stage | avg | p50 | p95 | p99 |
|---|---|---|---|---|
| Naive stage 1 (frame difference) | 0.346 | 0.330 | 0.394 | 0.694 |
| Naive stage 2 (CCL) | 0.464 | 0.414 | 0.642 | 1.925 |
| Naive stage 3 (tracking + unfiltered crossing) | 0.033 | 0.029 | 0.062 | 0.088 |
| Naive stage 4 (pixel-ratio occupancy) | 0.287 | 0.284 | 0.341 | 1.149 |
| **Naive total** | **1.130** | **1.044** | **1.501** | **3.459** |
| ZonePulse stage 1 (illumination-compensated BG) | 2.784 | 2.747 | 3.046 | 3.717 |
| ZonePulse stage 2 (morphology + CCL) | 1.287 | 1.263 | 1.420 | 2.145 |
| ZonePulse stage 3 (CV tracker) | 0.008 | 0.008 | 0.014 | 0.018 |
| ZonePulse stage 4 (tripwire + zones + BG update) | 0.874 | 0.857 | 0.953 | 1.502 |
| **ZonePulse total** | **4.952** | **4.871** | **5.515** | **7.209** |

Throughput from average total latency: Naive **884.96 FPS**, ZonePulse **201.94 FPS**.

| Scenario | Naive total avg / p50 / p95 / p99 (ms) | Naive FPS | ZonePulse total avg / p50 / p95 / p99 (ms) | ZonePulse FPS |
|---|---|---|---|---|
| Rush-Hour Entry Gate | 1.118 / 1.098 / 1.174 / 1.541 | 894.45 | 4.977 / 4.884 / 5.623 / 5.772 | 200.92 |
| Boundary-Jitter Hesitation | 1.046 / 1.042 / 1.078 / 1.118 | 956.02 | 4.915 / 4.878 / 5.020 / 5.887 | 203.46 |
| Lighting Flicker & Cloud Shift | 1.241 / 1.099 / 2.948 / 3.623 | 805.80 | 4.940 / 4.882 / 5.060 / 6.249 | 202.43 |
| Queue Dwell & Crowd Surge | 0.981 / 0.940 / 1.375 / 1.617 | 1019.37 | 5.054 / 4.884 / 6.850 / 7.792 | 197.86 |
| Empty Lobby Lighting Flicker (Control) | 1.304 / 1.017 / 2.980 / 3.824 | 766.87 | 4.848 / 4.799 / 4.960 / 6.713 | 206.27 |

## Honest limits

- ZonePulse crossing counts matched ground truth on all 5 synthetic scenarios, but it is not free of false detections: 4 on Lighting Flicker & Cloud Shift and 3 on the Empty Lobby control (Naive: 31 and 233).
- Track identity is not perfect: 16 ID switches / 8 fragmentations on Rush-Hour (pillar occlusions and people passing close together) and 11 / 7 on Lighting Flicker. Naive: 237 / 188 and 386 / 296.
- ZonePulse is about 4.4× slower than the Naive baseline (4.952 vs 1.130 ms/frame average), still far above real-time at 384×216.
- On the Empty Lobby control the Naive baseline recorded 0 false crossings, so its failure there shows up as false detections (233) and occupancy MAE (14.026), not as crossing counts.
- Results are on synthetic seeded overhead footage with blob-scale people. Real cameras add perspective, varied body sizes, and crowds that merge into one blob; merged blobs are not split.
- Naive occupancy is a raw foreground-pixel ratio, so it is fractional and sensitive to flicker; that is part of the baseline definition.

Built by Hafiz Haider Ali (Hafiz-builds-ai).
