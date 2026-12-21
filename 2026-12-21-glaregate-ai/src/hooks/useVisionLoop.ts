import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { CvEngine } from '../cv/analyze.ts'
import { DemoFeed } from '../demo/feed.ts'
import {
  ANALYSIS_H,
  ANALYSIS_W,
  SCENE_H,
  SCENE_W,
  TILE_COLS,
  TILE_ROWS,
} from '../types.ts'
import type {
  AnalysisResult,
  LogRow,
  Mode,
  Overlays,
  ScenarioId,
  Thresholds,
  UiSnapshot,
  Verdict,
} from '../types.ts'

interface VisionLoopOptions {
  displayRef: RefObject<HTMLCanvasElement | null>
  bestRef: RefObject<HTMLCanvasElement | null>
  videoRef: RefObject<HTMLVideoElement | null>
  imageRef: RefObject<HTMLImageElement | null>
  mode: Mode
  scenario: ScenarioId
  thresholds: Thresholds
  overlays: Overlays
  sourceLabel: string
  resetToken: number
  onSnapshot: (snapshot: UiSnapshot) => void
}

const LATENCY_WINDOW = 180
const STAGE_WINDOW = 30

export function useVisionLoop(options: VisionLoopOptions): void {
  const live = useRef(options)
  live.current = options

  useEffect(() => {
    const display = options.displayRef.current
    const best = options.bestRef.current
    if (!display || !best) return
    const ctx = display.getContext('2d', { willReadFrequently: true })
    const bestCtx = best.getContext('2d')
    if (!ctx || !bestCtx) return

    display.width = SCENE_W
    display.height = SCENE_H
    best.width = 320
    best.height = 180

    const analysis = document.createElement('canvas')
    analysis.width = ANALYSIS_W
    analysis.height = ANALYSIS_H
    const analysisCtx = analysis.getContext('2d', { willReadFrequently: true })
    if (!analysisCtx) return
    analysisCtx.imageSmoothingEnabled = true
    analysisCtx.imageSmoothingQuality = 'high'

    const edgeCanvas = document.createElement('canvas')
    edgeCanvas.width = ANALYSIS_W
    edgeCanvas.height = ANALYSIS_H
    const edgeCtx = edgeCanvas.getContext('2d')
    if (!edgeCtx) return
    const edgeImage = edgeCtx.createImageData(ANALYSIS_W, ANALYSIS_H)

    const engine = new CvEngine()
    const feed = new DemoFeed()

    const latency = new Float64Array(LATENCY_WINDOW)
    const stageLap = new Float64Array(STAGE_WINDOW)
    const stageGlare = new Float64Array(STAGE_WINDOW)
    const stageSobel = new Float64Array(STAGE_WINDOW)
    const stageExposure = new Float64Array(STAGE_WINDOW)
    let latencyCount = 0
    let latencyWrite = 0
    let stageCount = 0
    let stageWrite = 0
    const stamps: number[] = []

    let inspected = 0
    let passed = 0
    let warned = 0
    let rejected = 0
    let bestScore = -1
    let bestMeta: UiSnapshot['best'] = null
    const log: LogRow[] = []
    let logId = 1
    let lastLogAt = 0
    let lastVerdict: Verdict | null = null
    let lastSource = ''
    let lastUi = 0
    let appliedReset = live.current.resetToken
    let raf = 0

    const resetSession = () => {
      inspected = 0
      passed = 0
      warned = 0
      rejected = 0
      bestScore = -1
      bestMeta = null
      log.length = 0
      lastVerdict = null
      lastSource = ''
      latencyCount = 0
      latencyWrite = 0
      stageCount = 0
      stageWrite = 0
      stamps.length = 0
      bestCtx.fillStyle = '#0b1220'
      bestCtx.fillRect(0, 0, best.width, best.height)
    }

    const step = (now: number) => {
      const state = live.current
      if (state.resetToken !== appliedReset) {
        appliedReset = state.resetToken
        resetSession()
      }

      const ready = paintSource(ctx, feed, state, now)
      if (!ready) {
        raf = requestAnimationFrame(step)
        return
      }

      const down0 = performance.now()
      analysisCtx.drawImage(display, 0, 0, ANALYSIS_W, ANALYSIS_H)
      const pixels = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H)
      const downMs = performance.now() - down0
      const result = engine.analyze(pixels.data, state.thresholds)
      const totalMs = downMs + result.timing.stagesMs

      inspected++
      if (result.verdict === 'PASS') passed++
      else if (result.verdict === 'WARN') warned++
      else rejected++

      if (result.verdict === 'PASS' && result.score > bestScore + 0.15) {
        bestScore = result.score
        bestCtx.drawImage(display, 0, 0, best.width, best.height)
        bestMeta = {
          score: result.score,
          sharpness: result.sharpness,
          glarePct: result.glarePct,
          skewDeg: result.skewDeg,
          source: state.sourceLabel,
        }
      }

      paintOverlays(ctx, edgeCtx, edgeImage, result, state.overlays)

      stamps.push(now)
      while (stamps.length > 0 && now - stamps[0] > 1000) stamps.shift()

      latency[latencyWrite] = totalMs
      latencyWrite = (latencyWrite + 1) % LATENCY_WINDOW
      if (latencyCount < LATENCY_WINDOW) latencyCount++
      stageLap[stageWrite] = result.timing.laplacianMs
      stageGlare[stageWrite] = result.timing.glareMs
      stageSobel[stageWrite] = result.timing.sobelMs
      stageExposure[stageWrite] = result.timing.exposureMs
      stageWrite = (stageWrite + 1) % STAGE_WINDOW
      if (stageCount < STAGE_WINDOW) stageCount++

      const sourceChanged = state.sourceLabel !== lastSource
      const verdictChanged = result.verdict !== lastVerdict
      if (sourceChanged || verdictChanged || now - lastLogAt > 800) {
        lastLogAt = now
        lastVerdict = result.verdict
        lastSource = state.sourceLabel
        log.unshift({
          id: logId++,
          time: new Date().toLocaleTimeString('en-GB', { hour12: false }),
          source: state.sourceLabel,
          verdict: result.verdict,
          sharpness: result.sharpness,
          glarePct: result.glarePct,
          skewDeg: result.skewDeg,
          latencyMs: totalMs,
        })
        if (log.length > 12) log.pop()
      }

      if (now - lastUi > 120) {
        lastUi = now
        state.onSnapshot({
          armed: true,
          fps: stamps.length,
          latencyLive: totalMs,
          latencyAvg: meanOf(latency, latencyCount),
          latencyP95: percentileOf(latency, latencyCount, 0.95),
          stages: {
            laplacian: meanOf(stageLap, stageCount),
            glare: meanOf(stageGlare, stageCount),
            sobel: meanOf(stageSobel, stageCount),
            exposure: meanOf(stageExposure, stageCount),
          },
          analysis: {
            sharpness: result.sharpness,
            glarePct: result.glarePct,
            skewDeg: result.skewDeg,
            framingSafe: result.framingSafe,
            marginMinPct: result.marginMinPct,
            meanLuma: result.meanLuma,
            darkClipPct: result.darkClipPct,
            brightClipPct: result.brightClipPct,
            dynamicRange: result.dynamicRange,
            verdict: result.verdict,
            score: result.score,
            tip: result.tip,
            primary: result.primary,
            gates: result.gates,
          },
          counters: {
            inspected,
            passed,
            warned,
            rejected,
            blocked: rejected + warned,
          },
          best: bestMeta,
          log: log.slice(),
          sourceLabel: state.sourceLabel,
        })
      }

      raf = requestAnimationFrame(step)
    }

    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [options.bestRef, options.displayRef, options.imageRef, options.videoRef])
}

function paintSource(
  ctx: CanvasRenderingContext2D,
  feed: DemoFeed,
  state: VisionLoopOptions,
  now: number,
): boolean {
  if (state.mode === 'demo') {
    feed.draw(ctx, state.scenario, now)
    return true
  }
  if (state.mode === 'webcam') {
    const video = state.videoRef.current
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      paintIdle(ctx, 'Waiting for camera')
      return false
    }
    drawCover(ctx, video)
    return true
  }
  const image = state.imageRef.current
  if (!image || !image.complete || image.naturalWidth === 0) {
    paintIdle(ctx, 'Drop a photo to inspect')
    return false
  }
  drawContain(ctx, image)
  return true
}

function imageSize(image: HTMLImageElement): { w: number; h: number } {
  return { w: image.naturalWidth, h: image.naturalHeight }
}

function paintIdle(ctx: CanvasRenderingContext2D, label: string): void {
  ctx.fillStyle = '#101826'
  ctx.fillRect(0, 0, SCENE_W, SCENE_H)
  ctx.fillStyle = '#64748b'
  ctx.font = '600 32px Inter, "Liberation Sans", sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(label, SCENE_W / 2, SCENE_H / 2)
  ctx.textAlign = 'left'
}

function drawCover(ctx: CanvasRenderingContext2D, video: HTMLVideoElement): void {
  const scale = Math.max(SCENE_W / video.videoWidth, SCENE_H / video.videoHeight)
  const dw = video.videoWidth * scale
  const dh = video.videoHeight * scale
  ctx.drawImage(video, (SCENE_W - dw) / 2, (SCENE_H - dh) / 2, dw, dh)
}

function drawContain(ctx: CanvasRenderingContext2D, image: HTMLImageElement): void {
  const { w, h } = imageSize(image)
  ctx.fillStyle = '#101826'
  ctx.fillRect(0, 0, SCENE_W, SCENE_H)
  const scale = Math.min(SCENE_W / w, SCENE_H / h)
  const dw = w * scale
  const dh = h * scale
  ctx.drawImage(image, (SCENE_W - dw) / 2, (SCENE_H - dh) / 2, dw, dh)
}

function paintOverlays(
  ctx: CanvasRenderingContext2D,
  edgeCtx: CanvasRenderingContext2D,
  edgeImage: ImageData,
  result: AnalysisResult,
  overlays: Overlays,
): void {
  if (overlays.sobel) {
    const data = edgeImage.data
    data.fill(0)
    const mask = result.edgeMask
    for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
      if (mask[i] === 0) continue
      data[p] = 34
      data[p + 1] = 211
      data[p + 2] = 238
      data[p + 3] = 210
    }
    edgeCtx.putImageData(edgeImage, 0, 0)
    ctx.save()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(edgeCtx.canvas, 0, 0, SCENE_W, SCENE_H)
    ctx.restore()
  }

  if (overlays.glare) {
    const tileW = SCENE_W / TILE_COLS
    const tileH = SCENE_H / TILE_ROWS
    const tiles = result.glareTiles
    for (let i = 0; i < tiles.length; i++) {
      const ratio = tiles[i]
      if (ratio < 0.04) continue
      const alpha = Math.min(0.7, 0.16 + ratio * 0.85)
      const col = i % TILE_COLS
      const row = Math.floor(i / TILE_COLS)
      ctx.fillStyle =
        ratio > 0.4 ? `rgba(251, 113, 133, ${alpha})` : `rgba(251, 191, 36, ${alpha})`
      ctx.fillRect(col * tileW, row * tileH, tileW + 0.5, tileH + 0.5)
    }
  }

  if (overlays.grid) {
    ctx.save()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)'
    ctx.beginPath()
    for (let i = 1; i <= 2; i++) {
      const x = (SCENE_W / 3) * i
      const y = (SCENE_H / 3) * i
      ctx.moveTo(x, 0)
      ctx.lineTo(x, SCENE_H)
      ctx.moveTo(0, y)
      ctx.lineTo(SCENE_W, y)
    }
    ctx.stroke()
    const insetX = SCENE_W * 0.035
    const insetY = SCENE_H * 0.035
    ctx.lineWidth = 3
    ctx.strokeStyle = result.framingSafe ? 'rgba(52, 211, 153, 0.85)' : 'rgba(251, 113, 133, 0.9)'
    ctx.strokeRect(insetX, insetY, SCENE_W - insetX * 2, SCENE_H - insetY * 2)
    ctx.restore()
  }
}

function meanOf(values: Float64Array, count: number): number {
  if (count === 0) return 0
  let sum = 0
  for (let i = 0; i < count; i++) sum += values[i]
  return sum / count
}

function percentileOf(values: Float64Array, count: number, p: number): number {
  if (count === 0) return 0
  const copy = new Array<number>(count)
  for (let i = 0; i < count; i++) copy[i] = values[i]
  copy.sort((a, b) => a - b)
  const index = Math.min(count - 1, Math.max(0, Math.ceil(p * count) - 1))
  return copy[index]
}
