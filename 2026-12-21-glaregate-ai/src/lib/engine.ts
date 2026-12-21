import {
  ANALYSIS_H,
  ANALYSIS_W,
  EDGE_MIN,
  FRAME_H,
  FRAME_W,
  REJECT_LOG_INTERVAL_MS,
  SOFT_BLOCK_MAX,
} from './constants'
import { applyLowLight, applyMotionBlur, paintSpecularGlare } from './effects'
import { formatClock } from './format'
import { evaluateGate, sharpnessBand } from './gate'
import { drawHistogram } from './histogram'
import { analyzePixels, createScratch, type PixelMetrics } from './metrics'
import { markSoftBlocks, paintMask } from './overlay'
import { drawBaseScene } from './scene'
import { LatencyWindow } from './stats'
import type { Decision, DemoMode, GateEvent, MetricKey, Source, Thresholds } from './types'

export type Runtime = {
  view: HTMLCanvasElement
  viewCtx: CanvasRenderingContext2D
  overlay: HTMLCanvasElement
  overlayCtx: CanvasRenderingContext2D
  overlayImage: ImageData
  hist: HTMLCanvasElement
  base: HTMLCanvasElement
  baseCtx: CanvasRenderingContext2D
  baseDirty: boolean
  analysis: HTMLCanvasElement
  analysisCtx: CanvasRenderingContext2D
  scratch: ReturnType<typeof createScratch>
  blurTmp: Uint8ClampedArray
  latency: LatencyWindow
  frames: number
  blocked: number
  fpsMarks: number[]
  lastSig: string
  lastLogAt: number
  eventSeq: number
}

export type StepInput = {
  source: Source
  mode: DemoMode
  thresholds: Thresholds
  overlayOn: boolean
  video: HTMLVideoElement | null
  upload: CanvasImageSource | null
  now: number
}

export type StepResult = {
  ready: boolean
  metrics: PixelMetrics | null
  decision: Decision | 'IDLE'
  reason: string
  cause: MetricKey | null
  fps: number
  latency: number
  avg: number
  p95: number
  frames: number
  blocked: number
  saved: number
  event: GateEvent | null
}

function must2d(
  canvas: HTMLCanvasElement,
  opts?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', opts)
  if (!ctx) throw new Error('Canvas 2D is not available')
  return ctx
}

export function createRuntime(
  view: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  hist: HTMLCanvasElement,
): Runtime {
  view.width = FRAME_W
  view.height = FRAME_H
  overlay.width = ANALYSIS_W
  overlay.height = ANALYSIS_H

  const base = document.createElement('canvas')
  base.width = FRAME_W
  base.height = FRAME_H
  const analysis = document.createElement('canvas')
  analysis.width = ANALYSIS_W
  analysis.height = ANALYSIS_H
  const overlayCtx = must2d(overlay, { willReadFrequently: true })

  return {
    view,
    viewCtx: must2d(view, { willReadFrequently: true }),
    overlay,
    overlayCtx,
    overlayImage: overlayCtx.createImageData(ANALYSIS_W, ANALYSIS_H),
    hist,
    base,
    baseCtx: must2d(base),
    baseDirty: true,
    analysis,
    analysisCtx: must2d(analysis, { willReadFrequently: true }),
    scratch: createScratch(ANALYSIS_W, ANALYSIS_H),
    blurTmp: new Uint8ClampedArray(FRAME_W * FRAME_H * 4),
    latency: new LatencyWindow(120),
    frames: 0,
    blocked: 0,
    fpsMarks: [],
    lastSig: '',
    lastLogAt: 0,
    eventSeq: 1,
  }
}

export function resetRuntimeStats(rt: Runtime): void {
  rt.frames = 0
  rt.blocked = 0
  rt.latency.reset()
  rt.lastSig = ''
  rt.lastLogAt = 0
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  w: number,
  h: number,
): void {
  const scale = Math.max(w / sw, h / sh)
  const dw = sw * scale
  const dh = sh * scale
  ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

function drawContain(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  w: number,
  h: number,
): void {
  ctx.fillStyle = '#121820'
  ctx.fillRect(0, 0, w, h)
  const scale = Math.min(w / sw, h / sh)
  const dw = sw * scale
  const dh = sh * scale
  ctx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

function sourceSize(source: CanvasImageSource): { w: number; h: number } | null {
  if (source instanceof HTMLVideoElement) {
    if (source.videoWidth === 0 || source.videoHeight === 0) return null
    return { w: source.videoWidth, h: source.videoHeight }
  }
  if (source instanceof HTMLImageElement) {
    if (source.naturalWidth === 0) return null
    return { w: source.naturalWidth, h: source.naturalHeight }
  }
  if (source instanceof HTMLCanvasElement) return { w: source.width, h: source.height }
  return null
}

function paintWaiting(rt: Runtime): void {
  rt.viewCtx.fillStyle = '#070b14'
  rt.viewCtx.fillRect(0, 0, FRAME_W, FRAME_H)
  rt.overlayCtx.clearRect(0, 0, ANALYSIS_W, ANALYSIS_H)
  drawHistogram(rt.hist, null)
}

function drawSource(rt: Runtime, input: StepInput): boolean {
  if (input.source === 'demo') {
    if (rt.baseDirty) {
      drawBaseScene(rt.baseCtx, FRAME_W, FRAME_H)
      rt.baseDirty = false
    }
    rt.viewCtx.drawImage(rt.base, 0, 0)
    if (input.mode === 'blur') applyMotionBlur(rt.viewCtx, rt.blurTmp)
    else if (input.mode === 'glare') paintSpecularGlare(rt.viewCtx, FRAME_W, FRAME_H)
    else if (input.mode === 'dark') applyLowLight(rt.viewCtx)
    return true
  }

  if (input.source === 'webcam') {
    const video = input.video
    if (!video || video.readyState < 2) {
      paintWaiting(rt)
      return false
    }
    const size = sourceSize(video)
    if (!size) {
      paintWaiting(rt)
      return false
    }
    drawCover(rt.viewCtx, video, size.w, size.h, FRAME_W, FRAME_H)
    return true
  }

  if (!input.upload) {
    paintWaiting(rt)
    return false
  }
  const size = sourceSize(input.upload)
  if (!size) {
    paintWaiting(rt)
    return false
  }
  drawContain(rt.viewCtx, input.upload, size.w, size.h, FRAME_W, FRAME_H)
  return true
}

function maybeEvent(rt: Runtime, input: StepInput, decision: Decision, cause: MetricKey | null, message: string): GateEvent | null {
  const sig =
    input.source === 'demo'
      ? `demo:${input.mode}:${decision}:${cause ?? '-'}`
      : `${input.source}:${decision}:${cause ?? '-'}`
  const changed = sig !== rt.lastSig
  const repeatReject = decision === 'REJECT' && input.now - rt.lastLogAt > REJECT_LOG_INTERVAL_MS
  if (!changed && !repeatReject) return null
  rt.lastSig = sig
  rt.lastLogAt = input.now
  return {
    id: rt.eventSeq++,
    time: formatClock(new Date()),
    decision,
    message,
  }
}

function idleResult(rt: Runtime, reason: string): StepResult {
  const snap = rt.latency.snapshot()
  return {
    ready: false,
    metrics: null,
    decision: 'IDLE',
    reason,
    cause: null,
    fps: rt.fpsMarks.length,
    latency: snap.last,
    avg: snap.avg,
    p95: snap.p95,
    frames: rt.frames,
    blocked: rt.blocked,
    saved: rt.frames === 0 ? 0 : (rt.blocked / rt.frames) * 100,
    event: null,
  }
}

export function step(rt: Runtime, input: StepInput): StepResult {
  const drawn = drawSource(rt, input)
  if (!drawn) {
    return idleResult(
      rt,
      input.source === 'webcam' ? 'Waiting for a camera frame' : 'Waiting for an image',
    )
  }

  const t0 = performance.now()
  rt.analysisCtx.drawImage(rt.view, 0, 0, ANALYSIS_W, ANALYSIS_H)
  const image = rt.analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H)
  const metrics = analyzePixels(image.data, rt.scratch)
  const latency = performance.now() - t0
  rt.latency.push(latency)

  const gate = evaluateGate(metrics, input.thresholds)
  drawHistogram(rt.hist, metrics.histogram)
  rt.hist.dataset.bins = Array.from(metrics.histogram).join(',')
  rt.overlay.dataset.glarePixels = String(metrics.glareCount)

  if (!input.overlayOn) {
    rt.overlayCtx.clearRect(0, 0, ANALYSIS_W, ANALYSIS_H)
  } else {
    const sharp = sharpnessBand(metrics.sharpness, input.thresholds.minSharpness)
    if (sharp !== 'ok') markSoftBlocks(rt.scratch, SOFT_BLOCK_MAX)
    paintMask(rt.overlayImage, rt.scratch, {
      edges: true,
      blurField: sharp !== 'ok',
      edgeMin: EDGE_MIN,
    })
    rt.overlayCtx.putImageData(rt.overlayImage, 0, 0)
  }

  rt.frames += 1
  if (gate.decision === 'REJECT') rt.blocked += 1

  rt.fpsMarks.push(input.now)
  while (rt.fpsMarks.length > 0 && input.now - rt.fpsMarks[0] > 1000) rt.fpsMarks.shift()

  const snap = rt.latency.snapshot()
  return {
    ready: true,
    metrics,
    decision: gate.decision,
    reason: gate.detail,
    cause: gate.cause,
    fps: rt.fpsMarks.length,
    latency: snap.last,
    avg: snap.avg,
    p95: snap.p95,
    frames: rt.frames,
    blocked: rt.blocked,
    saved: (rt.blocked / rt.frames) * 100,
    event: maybeEvent(rt, input, gate.decision, gate.cause, gate.message),
  }
}
