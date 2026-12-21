import { useEffect, useRef, type MutableRefObject } from 'react'
import type { DopplerFrame } from '../lib/types'

const ROWS = 92

export function WaterfallCanvas({
  frameRef,
}: {
  frameRef: MutableRefObject<DopplerFrame | null>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const history = useRef<Float32Array[]>([])
  const lastStamp = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const draw = () => {
      const frame = frameRef.current
      if (frame && frame.timestampMs !== lastStamp.current) {
        lastStamp.current = frame.timestampMs
        history.current.unshift(frame.bandDb.slice())
        if (history.current.length > ROWS) history.current.pop()
      }

      const parent = canvas.parentElement
      const width = parent?.clientWidth ?? 640
      const height = parent?.clientHeight ?? 160
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr)
        canvas.height = Math.floor(height * dpr)
        canvas.style.width = `${width}px`
        canvas.style.height = `${height}px`
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintWaterfall(ctx, width, height, history.current, frame)
      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [frameRef])

  return <canvas ref={canvasRef} className="block h-full w-full" aria-label="Doppler spectrogram waterfall" />
}

function paintWaterfall(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  rows: Float32Array[],
  frame: DopplerFrame | null,
) {
  ctx.fillStyle = '#050910'
  ctx.fillRect(0, 0, width, height)
  if (rows.length === 0 || !frame) {
    ctx.fillStyle = '#8aa0b8'
    ctx.font = '12px "IBM Plex Mono", monospace'
    ctx.fillText('Spectrogram idle', 12, height / 2)
    return
  }

  const cols = rows[0].length
  let lo = Infinity
  let hi = -Infinity
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      lo = Math.min(lo, row[i])
      hi = Math.max(hi, row[i])
    }
  }
  lo = Math.min(lo, hi - 36)

  const image = ctx.createImageData(cols, rows.length)
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]
    for (let x = 0; x < cols; x++) {
      const t = Math.max(0, Math.min(1, (row[x] - lo) / (hi - lo + 1e-6)))
      const [r, g, b] = heat(t)
      const idx = (y * cols + x) * 4
      image.data[idx] = r
      image.data[idx + 1] = g
      image.data[idx + 2] = b
      image.data[idx + 3] = 255
    }
  }

  const off = document.createElement('canvas')
  off.width = cols
  off.height = rows.length
  const offCtx = off.getContext('2d')
  if (!offCtx) return
  offCtx.putImageData(image, 0, 0)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(off, 0, 0, width, height)

  const fMin = frame.bandHz[0]
  const fMax = frame.bandHz[frame.bandHz.length - 1]
  const cx = ((frame.measuredCarrierHz - fMin) / (fMax - fMin)) * width
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.beginPath()
  ctx.moveTo(cx, 0)
  ctx.lineTo(cx, height)
  ctx.stroke()
}

function heat(t: number): [number, number, number] {
  if (t < 0.35) {
    const u = t / 0.35
    return [6 + 8 * u, 12 + 40 * u, 28 + 70 * u]
  }
  if (t < 0.7) {
    const u = (t - 0.35) / 0.35
    return [14 + 20 * u, 52 + 150 * u, 98 + 90 * u]
  }
  const u = (t - 0.7) / 0.3
  return [34 + 200 * u, 202 + 40 * u, 188 - 40 * u]
}
