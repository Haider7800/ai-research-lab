# SketchFlow AI — Real-Time Whiteboard Sketch-to-Flowchart & Architecture Diagrammer

- **Grok Build:** https://cursor.com/agents/bc-e738e020-cc6e-5a1b-ae86-a1a0ef627a91

Turn a messy whiteboard sketch into a clean, directed flowchart: **100% client-side** computer vision on raw Canvas RGBA pixels, zero API keys, no network calls. Outputs a clean **SVG diagram** and live **Mermaid.js (flowchart LR)** code.

- **Live demo (Grok Build):** _TBD — will be updated once CloudAgent deploy finishes_
- **LinkedIn post:** _TBD — will be updated once the LinkedIn post is published_
- **Showcase visual:** /workspace/linkedin-visuals/2026-12-24-sketchflow-ai.png
- **UI screenshot:** /workspace/linkedin-visuals/2026-12-24-sketchflow-ai-ui.png

## Setup & run

```bash
cd 2026-12-24-sketchflow-ai
npm install
npm run dev          # http://localhost:5173
# production:
npm run build && npm run preview   # http://127.0.0.1:4173
# benchmark:
npm run benchmark    # = npx tsx scripts/benchmark.ts -> benchmark-results.json
```

Stack: Vite + React 18 + TypeScript + Tailwind CSS 4. Everything runs in the browser.

## Modes

- **1-Click Demo Mode** — 5 procedurally rendered messy whiteboard scenes (hand-drawn wobble, lighting artefacts, dust specks), each with ground-truth nodes (type + label) and directed edges:
  1. Auth & JWT Refresh (5 nodes, 5 arrows, diagonal shadow gradient)
  2. RAG Retrieval Pipeline (5 nodes, 4 arrows, top-left glare + dim bottom corner)
  3. CI/CD Canary Rollout (5 nodes, 5 arrows, warm uneven vignette)
  4. Payment Retry + DLQ (5 nodes, 5 arrows, faded dry-erase marker)
  5. Incident Triage Flow (6 nodes, 6 arrows, dual-lamp shadow + whiteboard specks)
- **Live Sketch Canvas** — draw ovals, boxes, diamonds, parallelograms, arrows, free pen, eraser (mouse/touch); a *Simulate Harsh Shadow & Glare* slider re-lights the board and detection updates live.
- **Webcam / Upload** — capture from webcam or upload a photo of a sketch (resized to the 480×320 working frame).
- **Telemetry & comparison** — per-stage latency bars, total ms, FPS, side-by-side Naive vs SketchFlow binarized masks and scores, rendered SVG flowchart, copyable Mermaid code.

## Architecture — src/cv/pipeline.ts

| Stage | SketchFlow 4-Stage CV | Naive baseline |
|---|---|---|
| 1 | **Bradley-Roth adaptive binarization**: O(W·H) integral image, 31×31 local mean, pixel is ink if I < mean·(1−0.12) | Global Otsu luminance threshold |
| 2 | **3×3 morphological closing** (bridges broken marker strokes) → 8-connected CCL; enclosed background regions (holes not touching the border) with sufficient area become node candidates; ink inside/around holes = node outline + label; remaining ink = connectors; specks rejected. Hole candidates that enclose another candidate (connector loops) are rejected. | Connected-component bounding boxes |
| 3 | **Shape classification**: Moore contour tracing → Ramer-Douglas-Peucker polygon; descriptors: rectangularity A/bboxArea, diamond-fill (rotated-Manhattan) score, circularity 4πA/P², corner count & vertex proximity to bbox corners vs edge midpoints, parallelogram slant, bbox-corner occupancy (rounded pill ends) → terminal, process, decision, io | Aspect-ratio + fill heuristic |
| 4 | **Directed arrows & topology**: connector fragments grouped, geodesic endpoints via BFS, arrowhead end = larger lateral V-wing spread + ink mass near the tip, endpoints snapped to nearest node boundary (≤26 px), directed graph → SVG + Mermaid | Endpoints snapped to boxes, direction guessed by reading order (left→right / top→bottom), no arrowhead analysis |

Demo mode overlays ground-truth labels on spatially matched detections for readability only; metrics use shape type and topology, never labels.

## Benchmark (npm run benchmark)

Both pipelines run on the same rendered 480×320 RGBA scenes. Accuracy is computed once per scene; latency uses 20 warm-up runs + **120 warm runs per scene = 600 timed runs per pipeline**. Runtime: Node v24.24.0, Intel(R) Xeon(R) Processor. Results: benchmark-results.json.

Matching: greedy one-to-one GT↔detection by bounding-box IoU ≥ 0.3. Shape accuracy = GT nodes matched with the correct type / GT nodes. False blobs = detected node candidates not matching any GT node. Arrow accuracy = GT directed edges recovered with correct source→target / GT directed edges.

### Overall

| Metric | Naive | SketchFlow |
|---|---|---|
| Nodes detected / GT | 15/26 | 26/26 |
| Correctly classified shapes | 2/26 | 26/26 |
| Shape classification accuracy | 7.7% | 100.0% |
| Shape precision | 13.3% | 100.0% |
| Shape F1 | 0.098 | 1.000 |
| Shadow/glare false blobs | 6 | 0 |
| Directed edges correct / GT | 0/25 | 25/25 |
| Directed arrow topology accuracy | 0.0% | 100.0% |
| Warm frame latency avg / p50 / p95 | 4.677 / 4.708 / 6.283 ms | 16.506 / 15.627 / 22.804 ms |
| Equivalent FPS (1000 / avg) | 213.81 | 60.58 |

### Per scene

| Scene | Artefact | Naive nodes det/GT | Naive shape acc | Naive false blobs | Naive edges ok | SF nodes det/GT | SF shape acc | SF false blobs | SF edges ok |
|---|---|---|---|---|---|---|---|---|---|
| Auth & JWT Refresh | Diagonal shadow gradient | 3/5 | 20.0% | 1 | 0/5 | 5/5 | 100.0% | 0 | 5/5 |
| RAG Retrieval Pipeline | Top-left glare + dim bottom corner | 3/5 | 0.0% | 1 | 0/4 | 5/5 | 100.0% | 0 | 4/4 |
| CI/CD Canary Rollout | Warm uneven vignette | 2/5 | 0.0% | 2 | 0/5 | 5/5 | 100.0% | 0 | 5/5 |
| Payment Retry + DLQ | Faded dry-erase marker | 3/5 | 0.0% | 1 | 0/5 | 5/5 | 100.0% | 0 | 5/5 |
| Incident Triage Flow | Dual-lamp shadow + whiteboard specks | 4/6 | 16.7% | 1 | 0/6 | 6/6 | 100.0% | 0 | 6/6 |

### Warm latency per stage (ms, 600 timed runs per pipeline)

| Stage | Naive avg | Naive p50 | Naive p95 | SketchFlow avg | SketchFlow p50 | SketchFlow p95 |
|---|---|---|---|---|---|---|
| Binarize (Otsu / Bradley-Roth integral) | 1.500 | 1.345 | 2.100 | 1.753 | 1.656 | 2.338 |
| CCL / Morph close + CCL + holes | 3.116 | 3.147 | 4.348 | 8.181 | 7.860 | 10.376 |
| Classify (bbox heuristic / RDP descriptors) | 0.006 | 0.006 | 0.010 | 2.461 | 2.223 | 3.845 |
| Graph (reading order / arrowhead + topology) | 0.027 | 0.025 | 0.044 | 4.061 | 3.810 | 5.830 |
| **Total frame** | **4.677** | **4.708** | **6.283** | **16.506** | **15.627** | **22.804** |

SketchFlow per-stage warm averages (ms): Integral binarize 1.753, Morph+CCL 8.181, Shape classify 2.461, Arrow+Graph 4.061.

**Honest scope note:** the 100% figures are on the 5 procedurally generated synthetic whiteboard scenes at 480×320 (deterministic seeds). Real photos with perspective distortion, touching shapes, junction/branching connectors or handwriting styles outside these conventions are not covered by this benchmark. Live in-browser latency shown in the UI is higher than the Node benchmark because it also runs the naive baseline, SVG/Mermaid generation and React rendering.
