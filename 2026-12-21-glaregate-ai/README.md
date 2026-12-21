# GlareGate AI

Real-time, in-browser gatekeeper for document capture. Every animation frame is scored for sharpness, specular glare, skew and framing, and exposure. The gate returns PASS, WARN, or REJECT before a frame is worth an OCR or VLM call.

The whole pipeline is client-side canvas math. No backend and no API keys.

## Run locally

```bash
npm install && npm run dev -- --host 0.0.0.0 --port 5173
```

Open http://localhost:5173. Demo Mode starts on the crisp document. Switch among the five synthetic scenarios, or run Auto-Cycle Benchmark. Webcam and photo upload use the same pipeline.

```bash
npm run build
```

## Pipeline

Analysis runs on a 384×216 downsample of the 1280×720 frame:

1. **Sharpness** — luminance, then variance of the 3×3 Laplacian `[0,1,0; 1,-4,1; 0,1,0]`. Default minimum 120.
2. **Glare** — pixels with luminance > 240 and `max(R,G,B)-min(R,G,B) < 28`, tallied on a 16×9 tile mask and drawn as a heatmap. Default maximum 4%.
3. **Skew** — Sobel Gx/Gy, magnitude-weighted orientation histogram folded into 0°–45°, plus a framing-margin check. Default maximum 8°.
4. **Exposure** — mean luminance, dark clip (Y ≤ 15), bright clip (Y ≥ 243), and dynamic range `(p95-p5)/255`.

Frame latency is the downsample plus those four stages, timed with `performance.now()`. FPS counts completed frames in the last second, including synthetic-feed rendering.

The demo scenarios are painted, then really filtered: motion blur is a box convolution, glare is a white low-chroma hotspot, tilt is a rotated clipped draw, and low light is a per-pixel exposure crush. The verdict numbers are measured, not scripted.

## Measured on this machine

Headless Chrome (Playwright), viewport 1280×800, dev server at http://127.0.0.1:5173. Each scenario was reset, then the median of 8 UI samples was taken after more than 48 frames. Gate accuracy was 5/5. Screenshot: `glaregate-demo.png`.

| Scenario | Verdict | FPS | Live / avg / p95 ms | Sharpness | Glare | Skew | Mean luma |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Crisp Document | PASS | 61.0 | 5.95 / 5.98 / 6.35 | 1641.85 | 0.00% | 0.02° | 80.5 |
| Motion Blur | REJECT | 32.5 | 4.00 / 3.99 / 4.20 | 4.05 | 0.00% | 0.08° | 80.5 |
| Specular Glare Flash | REJECT | 61.0 | 6.60 / 6.58 / 6.70 | 1080.90 | 9.26% | 0.06° | 87.8 |
| Tilted & Off-Frame | REJECT | 61.0 | 6.70 / 6.85 / 7.65 | 2414.20 | 0.00% | 20.44° | 93.0 |
| Low-Light Underexposed | REJECT | 57.5 | 3.80 / 3.78 / 4.15 | 26.75 | 0.00% | 0.19° | 9.4 |

Per-stage median milliseconds (Laplacian / Glare / Sobel / Exposure):

| Scenario | Laplacian | Glare | Sobel | Exposure | Other measured gates |
| --- | ---: | ---: | ---: | ---: | --- |
| Crisp | 0.55 | 0.29 | 1.56 | 0.47 | dark clip 0%, bright clip 0%, DR 74.51, framing safe |
| Motion Blur | 0.53 | 0.28 | 1.56 | 0.47 | dark clip 0%, bright clip 0%, DR 72.55, framing safe |
| Glare | 0.52 | 0.37 | 1.42 | 0.46 | bright clip 8.83%, DR 90.98, framing safe |
| Tilt | 0.57 | 0.32 | 1.63 | 0.57 | framing unsafe, margin 2.1%, DR 74.90 |
| Low light | 0.53 | 0.40 | 1.17 | 0.47 | dark clip 70.26%, bright clip 0%, DR 9.02 |

Motion-blur FPS is lower because that scenario runs a real full-frame box convolution before the CV stages. The latency columns above are the CV frame time, not that convolution.

Thresholds during the run: sharpness min 120, glare max 4%, skew max 8°.
