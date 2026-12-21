# GlareGate AI

**Live App:** https://glaregate.apps.grok.bot

![GlareGate AI Demo Mode](./glaregate-demo.png)


On-device camera quality gatekeeper. It inspects each frame in the browser for blur, specular glare, and bad exposure, then returns **PASS**, **WARN**, or **REJECT** before a downstream VLM, OCR, or YOLO call.

No API key. No frames leave the machine. Webcam video and uploaded images stay in the page.

Built by Hafiz-builds-ai.

## Run

```bash
npm install
npm run dev
```

Open the URL Vite prints (default `http://127.0.0.1:5173`).

Production build:

```bash
npm run build
npm run preview
```

`npm run build` typechecks with `tsc --noEmit`, then bundles with Vite.

## What you can do

- **1-Click Demo** draws a shipping-label inspection scene and runs it through the same pixel pipeline as a camera.
- Failure modes: **Clean Sharp**, **Motion Blur**, **Harsh Glare**, **Low-Light Dark**.
- **Auto-Cycle Stress Test** rotates those modes so the gate catches and rejects bad frames live.
- **Live Webcam** and **Upload Image** use that same pipeline with no synthetic effects applied.
- **Mask on** paints the live overlay: cyan Laplacian edges, red/amber specular hotspots, and an amber soft-texture field when the frame is blurry.
- Threshold sliders retune the gate while frames are coming in.

## Metrics

All scores are computed from the RGBA buffer of the frame that is on screen (analysis size 480×270, sampled from the 960×540 working frame).

- **Sharpness** — variance of a 4-neighbor Laplacian on BT.601 luminance  
  `L = I(x−1,y) + I(x+1,y) + I(x,y−1) + I(x,y+1) − 4 I(x,y)`
- **Specular glare %** — share of pixels that are near-white (`Y ≥ 246`, chroma `≤ 14`) and sit inside a saturated hotspot (local density `≥ 58%` in a 23×23 window). Thin text does not count.
- **Dark clip %** — share of pixels with `Y ≤ 8`.
- **Bright clip %** — share of pixels with `Y ≥ 250`.
- **Histogram** — 32 luminance bins of that same `Y`.

**REJECT** means at least one hard threshold failed and downstream inference is skipped. **WARN** is inside the margin band and is still forwarded. **PASS** is clear to send.

Default gates: sharpness floor `400`, glare `8%`, dark clip `18%`, bright clip `20%`. All four are live sliders.

Latency is the wall time of the downsample, pixel read, and metric pass, measured with `performance.now()`. The HUD shows the latest sample, a 120-frame average, and p95. Inference calls saved is `rejected ÷ inspected`.

A startup self-check (`src/lib/selfcheck.ts`) refuses to boot if flat fields, a checkerboard, a single hot pixel, a thin stroke, a real hotspot, the box blur, or the reject message format do not behave.

## Layout

```
src/lib/metrics.ts    luminance, Laplacian variance, glare, clips, histogram
src/lib/effects.ts    motion-blur box filter and low-light crush
src/lib/scene.ts      synthetic label used by demo mode
src/lib/gate.ts       PASS / WARN / REJECT
src/lib/engine.ts     frame loop shared by demo, webcam, and upload
src/App.tsx           UI, telemetry, event log
```
