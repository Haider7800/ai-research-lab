import { useEffect, useRef, type MutableRefObject } from 'react'
import type { DopplerFrame } from '../lib/types'

export function SpectrumCanvas({
  frameRef,
}: {
  frameRef: MutableRefObject<DopplerFrame | null>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const draw = () => {
      const parent = canvas.parentElement
      const width = parent?.clientWidth ?? 640
      const height = parent?.clientHeight ?? 180
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr)
        canvas.height = Math.floor(height * dpr)
        canvas.style.width = `${width}px`
        canvas.style.height = `${height}px`
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintSpectrum(ctx, width, height, frameRef.current)
      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [frameRef])

  return <canvas ref={canvasRef} className="block h-full w-full" aria-label="Doppler sideband spectrum" />
}

function paintSpectrum(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: DopplerFrame | null,
) {
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#07101c'
  ctx.fillRect(0, 0, width, height)

  const padL = 36
  const padR = 10
  const padT = 12
  const padB = 22
  const plotW = width - padL - padR
  const plotH = height - padT - padB

  ctx.strokeStyle = 'rgba(34, 211, 238, 0.08)'
  ctx.lineWidth = 1
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4
    ctx.beginPath()
    ctx.moveTo(padL, y)
    ctx.lineTo(padL + plotW, y)
    ctx.stroke()
  }

  if (!frame || frame.bandHz.length < 2) {
    ctx.fillStyle = '#8aa0b8'
    ctx.font = '12px "IBM Plex Mono", monospace'
    ctx.fillText('Awaiting 4096-pt FFT…', padL + 8, height / 2)
    return
  }

  const hz = frame.bandHz
  const db = frame.bandDb
  const fMin = hz[0]
  const fMax = hz[hz.length - 1]
  let dbMin = Infinity
  let dbMax = -Infinity
  for (let i = 0; i < db.length; i++) {
    dbMin = Math.min(dbMin, db[i])
    dbMax = Math.max(dbMax, db[i])
  }
  dbMin = Math.min(dbMin, dbMax - 40)
  const xOf = (f: number) => padL + ((f - fMin) / (fMax - fMin)) * plotW
  const yOf = (v: number) => padT + (1 - (v - dbMin) / (dbMax - dbMin + 1e-6)) * plotH

  const carrier = frame.measuredCarrierHz
  ctx.fillStyle = 'rgba(251, 191, 36, 0.08)'
  ctx.fillRect(xOf(carrier - 300), padT, xOf(carrier) - xOf(carrier - 300), plotH)
  ctx.fillStyle = 'rgba(251, 113, 133, 0.08)'
  ctx.fillRect(xOf(carrier), padT, xOf(carrier + 300) - xOf(carrier), plotH)

  ctx.beginPath()
  for (let i = 0; i < hz.length; i++) {
    const x = xOf(hz[i])
    const y = yOf(db[i])
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.strokeStyle = '#22d3ee'
  ctx.lineWidth = 1.6
  ctx.stroke()
  ctx.lineTo(xOf(hz[hz.length - 1]), padT + plotH)
  ctx.lineTo(xOf(hz[0]), padT + plotH)
  ctx.closePath()
  const fill = ctx.createLinearGradient(0, padT, 0, padT + plotH)
  fill.addColorStop(0, 'rgba(34, 211, 238, 0.28)')
  fill.addColorStop(1, 'rgba(34, 211, 238, 0.02)')
  ctx.fillStyle = fill
  ctx.fill()

  const cx = xOf(carrier)
  ctx.strokeStyle = 'rgba(232, 238, 247, 0.55)'
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(cx, padT)
  ctx.lineTo(cx, padT + plotH)
  ctx.stroke()
  ctx.setLineDash([])

  if (Math.abs(frame.peakDopplerHz) > 8) {
    const px = xOf(carrier + frame.peakDopplerHz)
    ctx.strokeStyle = frame.peakDopplerHz >= 0 ? '#fb7185' : '#fbbf24'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(px, padT)
    ctx.lineTo(px, padT + plotH)
    ctx.stroke()
  }

  ctx.fillStyle = '#8aa0b8'
  ctx.font = '10px "IBM Plex Mono", monospace'
  ctx.fillText(`${Math.round(fMin)}`, padL, height - 6)
  ctx.fillText(`${Math.round(carrier)} Hz`, cx - 28, height - 6)
  ctx.fillText(`${Math.round(fMax)}`, padL + plotW - 36, height - 6)
  ctx.fillText('dB', 6, padT + 8)
}
