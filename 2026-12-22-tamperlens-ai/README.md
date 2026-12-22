# TamperLens AI — Real-Time Visual Tamper & Spot-the-Difference CV Inspector

A 100% client-side, zero-API-key **Computer Vision** web app that detects real structural visual tampering (missing PCB components, altered invoice digits, punctured pharma blister packs, out-of-stock retail shelves) while rejecting false alarms caused by camera jitter and ambient lighting shifts.

Built by **Hafiz Haider Ali** ([Hafiz-builds-ai](https://www.linkedin.com/in/hafiz-builds-ai/)) — BS Artificial Intelligence (final semester, graduating June 2027) & Junior AI Engineer @ AI Instant Labs.

![TamperLens AI Demo](tamperlens-demo.png)

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-da59c5de-4f90-534d-a34d-a109eda4e94f
- **LinkedIn Post:** https://www.linkedin.com/feed/update/urn:li:activity:7541147394566938624/

## Why Naive `|A - B|` Pixel Diff Fails

In production visual QA, a 3–6 px camera shift or a slight exposure drift turns naive pixel differencing (`|A - B|`) into a wall of red false alarms (up to **55.45%** of pixels flagged on a shifted blister pack, and **22.31%** flagged on a completely clean control board).

## 4-Stage Real-Time CV Pipeline (`384x216` Canvas ImageData)

1. **Illumination Normalization:** Matches test-frame luminance mean and standard deviation (gain + offset compensation) to the reference frame.
2. **Coarse-to-Fine Translation Alignment:** 2x downsampled coarse search (`±10 px`) followed by full-resolution refinement to lock out camera shift `(dx, dy)`.
3. **Windowed SSIM + Sobel Gradient Edge Diff:** Computes local `4x4` structural dissimilarity (`DSSIM`) plus Sobel gradient magnitude delta, followed by `3x3` morphological despeckling.
4. **Connected-Component Blob Clustering:** BFS region extraction with bounding boxes, area %, peak anomaly score, and `CLEAN PASS` vs `TAMPER DETECTED` verdict.

## Measured Benchmark Results (Node/V8 `scripts/benchmark.ts`, 120 warm runs/scene, `384x216`)

| Scene | Injected Shift | Detected Shift | Naive `|A-B|` Flagged | TamperLens Area | False-Alarm Cut | Verdict | Warm Avg / p95 |
|---|---:|---:|---:|---:|---:|---|---:|
| PCB Board QA | (4, -3) | (4, -3) | 22.20% | 2.39% (2 regions) | -89.2% | TAMPER DETECTED | 4.16 / 5.49 ms |
| Invoice Tamper | (-3, 2) | (-3, 2) | 11.23% | 0.41% (1 region) | -96.3% | TAMPER DETECTED | 4.15 / 6.30 ms |
| Pharma Blister Pack | (5, 2) | (5, 2) | 55.45% | 2.95% (2 regions) | -94.7% | TAMPER DETECTED | 4.44 / 5.82 ms |
| Retail Shelf Audit | (-5, -2) | (-5, -2) | 18.72% | 5.34% (3 regions) | -71.5% | TAMPER DETECTED | 3.74 / 3.75 ms |
| Clean Control Pass | (6, -4) | (6, -4) | 22.31% | 0.00% (0 regions) | -100.0% | CLEAN PASS | 4.00 / 4.08 ms |

- **Scenario Accuracy:** **5/5**
- **Exact Shift Recovery:** **5/5**
- **Per-Stage Warm Averages:** Normalization `0.76–0.91 ms` · Alignment `1.89–2.30 ms` · SSIM + Sobel `1.05–1.20 ms` · Clustering `0.03–0.05 ms`

## Run Locally (1 Command)

```bash
npm install && npm run dev
```

Run the deterministic benchmark:

```bash
npm run benchmark
```

## Honest Limits
- Translation alignment (`±10 px`) handles camera jitter and small shifts, not severe rotation, scale changes, or 3D perspective tilt (which require homography / ORB keypoint matching).
- Strong specular glare or deep cast shadows localized to one corner can still raise local DSSIM scores unless multi-angle lighting or polarization is used.
