import {
  BRIGHT_CLIP_Y,
  DARK_CLIP_Y,
  GLARE_CHROMA_MAX,
  GLARE_DENSITY,
  GLARE_RADIUS,
  GLARE_Y,
} from './constants'

export type Scratch = {
  width: number
  height: number
  y: Float32Array
  candidates: Uint8Array
  glareMask: Uint8Array
  edgeMag: Uint16Array
  integral: Float64Array
  histogram: Uint32Array
  blockFlags: Uint8Array
}

export type PixelMetrics = {
  sharpness: number
  glarePct: number
  darkClipPct: number
  brightClipPct: number
  meanY: number
  glareCount: number
  pixelCount: number
  histogram: Uint32Array
  glareMask: Uint8Array
  edgeMag: Uint16Array
  width: number
  height: number
}

export function createScratch(width: number, height: number): Scratch {
  return {
    width,
    height,
    y: new Float32Array(width * height),
    candidates: new Uint8Array(width * height),
    glareMask: new Uint8Array(width * height),
    edgeMag: new Uint16Array(width * height),
    integral: new Float64Array((width + 1) * (height + 1)),
    histogram: new Uint32Array(32),
    blockFlags: new Uint8Array(width * height),
  }
}

/**
 * Real per-frame CV metrics on an RGBA buffer.
 * Sharpness is the variance of a 4-neighbor Laplacian on BT.601 luminance.
 * Glare is a saturated, low-chroma hotspot: a candidate pixel only counts when
 * its local window is mostly the same saturated class, so thin white strokes
 * do not masquerade as specular blobs.
 */
export function analyzePixels(data: Uint8ClampedArray, scratch: Scratch): PixelMetrics {
  const w = scratch.width
  const h = scratch.height
  const n = w * h
  const y = scratch.y
  const candidates = scratch.candidates
  const glareMask = scratch.glareMask
  const histogram = scratch.histogram

  histogram.fill(0)
  candidates.fill(0)
  glareMask.fill(0)

  let sumY = 0
  let dark = 0
  let bright = 0

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = data[p]
    const g = data[p + 1]
    const b = data[p + 2]
    const lum = 0.299 * r + 0.587 * g + 0.114 * b
    y[i] = lum
    sumY += lum

    // Nudge past binary rounding so a true 128 lands in bin 16, not 15.
    const bin = Math.min(31, Math.max(0, Math.floor((lum + 1e-4) * 0.125)))
    histogram[bin]++
    if (lum <= DARK_CLIP_Y) dark++
    if (lum >= BRIGHT_CLIP_Y) bright++

    const max = r > g ? (r > b ? r : b) : g > b ? g : b
    const min = r < g ? (r < b ? r : b) : g < b ? g : b
    if (lum >= GLARE_Y && max - min <= GLARE_CHROMA_MAX) candidates[i] = 1
  }

  const integral = scratch.integral
  const stride = w + 1
  for (let x = 0; x <= w; x++) integral[x] = 0
  for (let yy = 1; yy <= h; yy++) {
    let rowSum = 0
    const srcRow = (yy - 1) * w
    const dst = yy * stride
    const prev = (yy - 1) * stride
    integral[dst] = 0
    for (let x = 1; x <= w; x++) {
      rowSum += candidates[srcRow + (x - 1)]
      integral[dst + x] = integral[prev + x] + rowSum
    }
  }

  const radius = GLARE_RADIUS
  let glareCount = 0
  for (let i = 0; i < n; i++) {
    if (candidates[i] === 0) continue
    const x = i % w
    const yy = (i / w) | 0
    const x0 = x - radius < 0 ? 0 : x - radius
    const y0 = yy - radius < 0 ? 0 : yy - radius
    const x1 = x + radius + 1 > w ? w : x + radius + 1
    const y1 = yy + radius + 1 > h ? h : yy + radius + 1
    const area = (x1 - x0) * (y1 - y0)
    const sum =
      integral[y1 * stride + x1] -
      integral[y0 * stride + x1] -
      integral[y1 * stride + x0] +
      integral[y0 * stride + x0]
    if (sum / area >= GLARE_DENSITY) {
      glareMask[i] = 1
      glareCount++
    }
  }

  const edgeMag = scratch.edgeMag
  edgeMag.fill(0)
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let yy = 1; yy < h - 1; yy++) {
    const row = yy * w
    for (let x = 1; x < w - 1; x++) {
      const i = row + x
      const lap = y[i - 1] + y[i + 1] + y[i - w] + y[i + w] - 4 * y[i]
      const mag = lap < 0 ? -lap : lap
      edgeMag[i] = mag > 65535 ? 65535 : mag
      sum += lap
      sumSq += lap * lap
      count++
    }
  }

  const mean = count === 0 ? 0 : sum / count
  const sharpness = count === 0 ? 0 : sumSq / count - mean * mean

  return {
    sharpness,
    glarePct: n === 0 ? 0 : (glareCount / n) * 100,
    darkClipPct: n === 0 ? 0 : (dark / n) * 100,
    brightClipPct: n === 0 ? 0 : (bright / n) * 100,
    meanY: n === 0 ? 0 : sumY / n,
    glareCount,
    pixelCount: n,
    histogram,
    glareMask,
    edgeMag,
    width: w,
    height: h,
  }
}
