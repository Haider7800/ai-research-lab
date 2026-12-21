import { ANALYSIS_H, ANALYSIS_W, TILE_COLS, TILE_ROWS } from '../types.ts'
import type { AnalysisResult, Thresholds } from '../types.ts'
import { classifyGates, combineVerdict, frameScore, pickPrimary, roast } from './verdict.ts'

const TILE_COUNT = TILE_COLS * TILE_ROWS
const ORIENT_BINS = 90

/**
 * Reusable 4-stage document gate. Every buffer is allocated once and
 * overwritten per frame so the animation loop does not churn the heap.
 */
export class CvEngine {
  readonly width = ANALYSIS_W
  readonly height = ANALYSIS_H
  private readonly luma = new Float32Array(ANALYSIS_W * ANALYSIS_H)
  private readonly gx = new Float32Array(ANALYSIS_W * ANALYSIS_H)
  private readonly gy = new Float32Array(ANALYSIS_W * ANALYSIS_H)
  private readonly mag = new Float32Array(ANALYSIS_W * ANALYSIS_H)
  private readonly edgeMask = new Uint8Array(ANALYSIS_W * ANALYSIS_H)
  private readonly glareTiles = new Float32Array(TILE_COUNT)
  private readonly tileHot = new Uint32Array(TILE_COUNT)
  private readonly lumaHist = new Uint32Array(256)
  private readonly magHist = new Uint32Array(1600)
  private readonly orient = new Float64Array(ORIENT_BINS)
  private readonly orientSmooth = new Float64Array(ORIENT_BINS)
  private readonly xHist = new Uint32Array(ANALYSIS_W)
  private readonly yHist = new Uint32Array(ANALYSIS_H)

  analyze(rgba: Uint8ClampedArray, thresholds: Thresholds): AnalysisResult {
    const width = this.width
    const height = this.height
    const n = width * height

    const t0 = performance.now()
    this.buildLuma(rgba, n)
    const sharpness = this.laplacianVariance(width, height)
    const t1 = performance.now()
    const glarePct = this.detectGlare(rgba, width, height)
    const t2 = performance.now()
    const skew = this.estimateSkew(width, height)
    const t3 = performance.now()
    const exposure = this.exposureStats(n)
    const t4 = performance.now()

    const metrics = {
      sharpness,
      glarePct,
      skewDeg: skew.skewDeg,
      framingSafe: skew.framingSafe,
      marginMinPct: skew.marginMinPct,
      meanLuma: exposure.mean,
      darkClipPct: exposure.darkClipPct,
      brightClipPct: exposure.brightClipPct,
      dynamicRange: exposure.dynamicRange,
    }
    const gates = classifyGates(metrics, thresholds)
    const verdict = combineVerdict(gates)
    const primary = pickPrimary(metrics, gates)
    const score = frameScore(metrics, thresholds, skew.framingSafe)

    return {
      ...metrics,
      glareTiles: this.glareTiles,
      margins: skew.margins,
      strongEdges: skew.strongEdges,
      timing: {
        laplacianMs: t1 - t0,
        glareMs: t2 - t1,
        sobelMs: t3 - t2,
        exposureMs: t4 - t3,
        stagesMs: t4 - t0,
      },
      verdict,
      score,
      tip: roast(metrics, primary, verdict),
      primary,
      gates,
      edgeMask: this.edgeMask,
    }
  }

  private buildLuma(rgba: Uint8ClampedArray, n: number): void {
    const luma = this.luma
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      luma[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
    }
  }

  /**
   * Variance of the 4-neighbor discrete Laplacian
   * kernel [0,1,0; 1,-4,1; 0,1,0]. Higher means sharper.
   */
  private laplacianVariance(width: number, height: number): number {
    const luma = this.luma
    let sum = 0
    let sumSq = 0
    let count = 0
    for (let y = 1; y < height - 1; y++) {
      const row = y * width
      for (let x = 1; x < width - 1; x++) {
        const i = row + x
        const lap = luma[i - width] + luma[i - 1] + luma[i + 1] + luma[i + width] - 4 * luma[i]
        sum += lap
        sumSq += lap * lap
        count++
      }
    }
    if (count === 0) return 0
    const mean = sum / count
    const variance = sumSq / count - mean * mean
    return variance > 0 ? variance : 0
  }

  /**
   * Specular hotspots: blown-out and nearly neutral pixels, accumulated
   * into a 16×9 tile mask so the heatmap can be drawn live.
   */
  private detectGlare(rgba: Uint8ClampedArray, width: number, height: number): number {
    const tileW = width / TILE_COLS
    const tileH = height / TILE_ROWS
    this.tileHot.fill(0)
    let hot = 0
    const total = width * height
    for (let y = 0; y < height; y++) {
      const ty = Math.min(TILE_ROWS - 1, Math.floor(y / tileH))
      const row = y * width
      for (let x = 0; x < width; x++) {
        const p = (row + x) * 4
        const r = rgba[p]
        const g = rgba[p + 1]
        const b = rgba[p + 2]
        const luma = 0.299 * r + 0.587 * g + 0.114 * b
        const max = r > g ? (r > b ? r : b) : g > b ? g : b
        const min = r < g ? (r < b ? r : b) : g < b ? g : b
        if (luma > 240 && max - min < 28) {
          hot++
          const tx = Math.min(TILE_COLS - 1, Math.floor(x / tileW))
          this.tileHot[ty * TILE_COLS + tx]++
        }
      }
    }
    const tileArea = tileW * tileH
    const tiles = this.glareTiles
    for (let i = 0; i < TILE_COUNT; i++) {
      tiles[i] = this.tileHot[i] / tileArea
    }
    return (hot / total) * 100
  }

  /**
   * Sobel Gx/Gy, then a magnitude-weighted orientation histogram folded
   * into a document skew angle in [0°, 45°]. Framing uses the same
   * strong-edge set: a safe capture keeps the document off the image border.
   */
  private estimateSkew(width: number, height: number): {
    skewDeg: number
    framingSafe: boolean
    marginMinPct: number
    margins: { left: number; right: number; top: number; bottom: number }
    strongEdges: number
  } {
    const luma = this.luma
    const gx = this.gx
    const gy = this.gy
    const mag = this.mag
    const magHist = this.magHist
    magHist.fill(0)
    let considered = 0

    for (let y = 1; y < height - 1; y++) {
      const row = y * width
      for (let x = 1; x < width - 1; x++) {
        const i = row + x
        const tl = luma[i - width - 1]
        const tc = luma[i - width]
        const tr = luma[i - width + 1]
        const ml = luma[i - 1]
        const mr = luma[i + 1]
        const bl = luma[i + width - 1]
        const bc = luma[i + width]
        const br = luma[i + width + 1]
        const gxx = -tl + tr - 2 * ml + 2 * mr - bl + br
        const gyy = -tl - 2 * tc - tr + bl + 2 * bc + br
        gx[i] = gxx
        gy[i] = gyy
        const m = Math.sqrt(gxx * gxx + gyy * gyy)
        mag[i] = m
        if (m > 20) {
          considered++
          const bin = m >= 1599 ? 1599 : Math.floor(m)
          magHist[bin]++
        }
      }
    }

    const edgeMask = this.edgeMask
    edgeMask.fill(0)
    const emptyMargins = { left: 0, right: 0, top: 0, bottom: 0 }
    if (considered < 80) {
      return {
        skewDeg: 0,
        framingSafe: false,
        marginMinPct: 0,
        margins: emptyMargins,
        strongEdges: considered,
      }
    }

    const keep = Math.max(1, Math.floor(considered * 0.3))
    let seen = 0
    let threshold = 48
    for (let bin = magHist.length - 1; bin >= 0; bin--) {
      seen += magHist[bin]
      if (seen >= keep) {
        threshold = Math.max(32, bin)
        break
      }
    }

    const orient = this.orient
    orient.fill(0)
    let strong = 0
    for (let y = 1; y < height - 1; y++) {
      const row = y * width
      for (let x = 1; x < width - 1; x++) {
        const i = row + x
        const m = mag[i]
        if (m < threshold) continue
        edgeMask[i] = 1
        strong++
        const deg = (Math.atan2(gy[i], gx[i]) * 180) / Math.PI
        let edge = deg + 90
        edge = ((edge % 180) + 180) % 180
        if (edge >= 90) edge -= 90
        let skew = edge > 45 ? edge - 90 : edge
        if (skew >= 45) skew = -45
        let idx = Math.round(skew + 45)
        if (idx < 0) idx = 0
        if (idx >= ORIENT_BINS) idx = 0
        orient[idx] += m * m
      }
    }

    const smooth = this.orientSmooth
    for (let i = 0; i < ORIENT_BINS; i++) {
      const a = orient[(i - 2 + ORIENT_BINS) % ORIENT_BINS]
      const b = orient[(i - 1 + ORIENT_BINS) % ORIENT_BINS]
      const c = orient[i]
      const d = orient[(i + 1) % ORIENT_BINS]
      const e = orient[(i + 2) % ORIENT_BINS]
      smooth[i] = a + 2 * b + 3 * c + 2 * d + e
    }
    let peak = 0
    let peakVal = -1
    for (let i = 0; i < ORIENT_BINS; i++) {
      if (smooth[i] > peakVal) {
        peakVal = smooth[i]
        peak = i
      }
    }
    const left = smooth[(peak - 1 + ORIENT_BINS) % ORIENT_BINS]
    const right = smooth[(peak + 1) % ORIENT_BINS]
    const denom = left - 2 * smooth[peak] + right
    let delta = 0
    if (denom !== 0) {
      delta = (0.5 * (left - right)) / denom
      if (delta > 0.5) delta = 0.5
      if (delta < -0.5) delta = -0.5
    }
    const skewSigned = peak + delta - 45
    const skewDeg = Math.abs(skewSigned)

    this.xHist.fill(0)
    this.yHist.fill(0)
    for (let y = 1; y < height - 1; y++) {
      const row = y * width
      for (let x = 1; x < width - 1; x++) {
        if (edgeMask[row + x] === 0) continue
        this.xHist[x]++
        this.yHist[y]++
      }
    }
    const leftPx = percentileIndex(this.xHist, strong, 0.02)
    const rightPx = percentileIndex(this.xHist, strong, 0.98)
    const topPx = percentileIndex(this.yHist, strong, 0.02)
    const bottomPx = percentileIndex(this.yHist, strong, 0.98)
    const margins = {
      left: (leftPx / width) * 100,
      right: ((width - 1 - rightPx) / width) * 100,
      top: (topPx / height) * 100,
      bottom: ((height - 1 - bottomPx) / height) * 100,
    }
    const marginMinPct = Math.min(margins.left, margins.right, margins.top, margins.bottom)
    const framingSafe = strong >= 80 && marginMinPct >= 3.5

    return { skewDeg, framingSafe, marginMinPct, margins, strongEdges: strong }
  }

  private exposureStats(n: number): {
    mean: number
    darkClipPct: number
    brightClipPct: number
    dynamicRange: number
  } {
    const hist = this.lumaHist
    hist.fill(0)
    const luma = this.luma
    let sum = 0
    let dark = 0
    let bright = 0
    for (let i = 0; i < n; i++) {
      const y = luma[i]
      sum += y
      const bin = y <= 0 ? 0 : y >= 255 ? 255 : Math.round(y)
      hist[bin]++
      if (y <= 15) dark++
      else if (y >= 243) bright++
    }
    const p5 = histogramPercentile(hist, n, 0.05)
    const p95 = histogramPercentile(hist, n, 0.95)
    return {
      mean: sum / n,
      darkClipPct: (dark / n) * 100,
      brightClipPct: (bright / n) * 100,
      dynamicRange: ((p95 - p5) / 255) * 100,
    }
  }
}

function histogramPercentile(hist: Uint32Array, total: number, p: number): number {
  const target = total * p
  let acc = 0
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i]
    if (acc >= target) return i
  }
  return hist.length - 1
}

function percentileIndex(hist: Uint32Array, total: number, p: number): number {
  if (total <= 0) return 0
  const target = Math.max(1, Math.ceil(total * p))
  let acc = 0
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i]
    if (acc >= target) return i
  }
  return hist.length - 1
}
