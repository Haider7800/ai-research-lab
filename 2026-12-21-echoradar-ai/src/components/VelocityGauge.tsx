import { useEffect, useRef, type MutableRefObject } from 'react'
import type { DopplerFrame } from '../lib/types'

export function VelocityGauge({
  frameRef,
  velocityCmS,
}: {
  frameRef: MutableRefObject<DopplerFrame | null>
  velocityCmS: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    let needle = 0

    const draw = () => {
      const target = frameRef.current?.velocityCmS ?? 0
      needle += (target - needle) * 0.22
      const size = canvas.parentElement?.clientWidth ?? 200
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const css = Math.min(size, 188)
      if (canvas.width !== Math.floor(css * dpr)) {
        canvas.width = Math.floor(css * dpr)
        canvas.height = Math.floor(css * dpr)
        canvas.style.width = `${css}px`
        canvas.style.height = `${css}px`
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paintGauge(ctx, css, needle)
      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [frameRef])

  const approaching = velocityCmS > 4
  const receding = velocityCmS < -4

  return (
    <div className="flex flex-col items-center">
      <canvas ref={canvasRef} aria-label="Radial hand velocity gauge" />
      <div
        className="mono -mt-7 text-center text-xl font-semibold tracking-tight"
        data-testid="telemetry-velocity"
        style={{ color: approaching ? '#fb7185' : receding ? '#fbbf24' : '#e8eef7' }}
      >
        {velocityCmS >= 0 ? '+' : ''}
        {velocityCmS.toFixed(1)}
        <span className="ml-1 text-xs text-[#8aa0b8]">cm/s</span>
      </div>
      <div className="mt-1 text-[11px] uppercase tracking-[0.18em] text-[#8aa0b8]">
        {approaching ? 'Approaching · PUSH' : receding ? 'Receding · PULL' : 'Radial velocity'}
      </div>
    </div>
  )
}

function paintGauge(ctx: CanvasRenderingContext2D, size: number, velocity: number) {
  ctx.clearRect(0, 0, size, size)
  const cx = size / 2
  const cy = size / 2 + 8
  const r = size * 0.38
  const start = Math.PI * 0.75
  const end = Math.PI * 2.25

  ctx.lineWidth = 10
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, start, Math.PI * 1.5)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(251, 113, 133, 0.4)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, Math.PI * 1.5, end)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(34, 211, 238, 0.18)'
  ctx.lineWidth = 1
  for (let i = 0; i <= 8; i++) {
    const a = start + ((end - start) * i) / 8
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14))
    ctx.lineTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6))
    ctx.stroke()
  }

  const clamped = Math.max(-120, Math.min(120, velocity))
  const t = (clamped + 120) / 240
  const angle = start + t * (end - start)
  ctx.strokeStyle = clamped >= 0 ? '#fb7185' : '#fbbf24'
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(cx, cy)
  ctx.lineTo(cx + Math.cos(angle) * (r - 16), cy + Math.sin(angle) * (r - 16))
  ctx.stroke()
  ctx.fillStyle = '#e8eef7'
  ctx.beginPath()
  ctx.arc(cx, cy, 3.5, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#8aa0b8'
  ctx.font = '10px "IBM Plex Mono", monospace'
  ctx.fillText('−120', 10, cy + r * 0.72)
  ctx.fillText('+120', size - 38, cy + r * 0.72)
}
