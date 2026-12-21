import { useEffect, useRef, type MutableRefObject } from 'react'
import type { DopplerFrame, GestureEvent } from '../lib/types'

interface Pulse {
  born: number
  color: string
}

export function RadarScope({
  frameRef,
  lastGesture,
}: {
  frameRef: MutableRefObject<DopplerFrame | null>
  lastGesture: GestureEvent | null
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pulses = useRef<Pulse[]>([])
  const lastId = useRef(0)

  useEffect(() => {
    if (!lastGesture || lastGesture.id === lastId.current) return
    lastId.current = lastGesture.id
    const color =
      lastGesture.kind === 'PUSH' ? '#fb7185' : lastGesture.kind === 'PULL' ? '#fbbf24' : '#34d399'
    pulses.current.push({ born: performance.now(), color })
  }, [lastGesture])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const draw = () => {
      const parent = canvas.parentElement
      const size = Math.min(parent?.clientWidth ?? 260, parent?.clientHeight ?? 260)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (canvas.width !== Math.floor(size * dpr) || canvas.height !== Math.floor(size * dpr)) {
        canvas.width = Math.floor(size * dpr)
        canvas.height = Math.floor(size * dpr)
        canvas.style.width = `${size}px`
        canvas.style.height = `${size}px`
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const now = performance.now()
      pulses.current = pulses.current.filter((p) => now - p.born < 1400)
      paintScope(ctx, size, now, frameRef.current, pulses.current)
      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [frameRef])

  return (
    <div className="flex h-full items-center justify-center" data-testid="radar-scope">
      <canvas ref={canvasRef} aria-label="Sonar radar scope" />
    </div>
  )
}

function paintScope(
  ctx: CanvasRenderingContext2D,
  size: number,
  now: number,
  frame: DopplerFrame | null,
  pulses: Pulse[],
) {
  ctx.clearRect(0, 0, size, size)
  const cx = size / 2
  const cy = size / 2
  const r = size * 0.46

  const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, r)
  bg.addColorStop(0, '#0b1c2c')
  bg.addColorStop(1, '#061018')
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = 'rgba(34, 211, 238, 0.22)'
  ctx.lineWidth = 1
  for (let i = 1; i <= 4; i++) {
    ctx.beginPath()
    ctx.arc(cx, cy, (r * i) / 4, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.moveTo(cx - r, cy)
  ctx.lineTo(cx + r, cy)
  ctx.moveTo(cx, cy - r)
  ctx.lineTo(cx, cy + r)
  ctx.stroke()

  const sweep = ((now / 2400) % 1) * Math.PI * 2
  const trail = ctx.createConicGradient(sweep - 0.9, cx, cy)
  trail.addColorStop(0, 'rgba(34, 211, 238, 0)')
  trail.addColorStop(0.18, 'rgba(34, 211, 238, 0.16)')
  trail.addColorStop(0.22, 'rgba(52, 211, 153, 0.0)')
  ctx.fillStyle = trail
  ctx.beginPath()
  ctx.moveTo(cx, cy)
  ctx.arc(cx, cy, r, sweep - 0.9, sweep)
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = '#34d399'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(cx, cy)
  ctx.lineTo(cx + Math.cos(sweep) * r, cy + Math.sin(sweep) * r)
  ctx.stroke()

  for (const pulse of pulses) {
    const age = (now - pulse.born) / 1400
    ctx.strokeStyle = pulse.color
    ctx.globalAlpha = 1 - age
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(cx, cy, 10 + age * (r - 12), 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  if (frame && frame.motion) {
    const speed = Math.min(1, Math.abs(frame.velocityCmS) / 90)
    const range = frame.peakDopplerHz >= 0 ? 0.28 + (1 - speed) * 0.18 : 0.62 + speed * 0.18
    const bearing = frame.peakDopplerHz >= 0 ? -0.55 : 0.7
    const bx = cx + Math.cos(bearing) * r * range
    const by = cy + Math.sin(bearing) * r * range
    ctx.fillStyle = frame.peakDopplerHz >= 0 ? '#fb7185' : '#fbbf24'
    ctx.beginPath()
    ctx.arc(bx, by, 4.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = ctx.fillStyle
    ctx.globalAlpha = 0.45
    ctx.beginPath()
    ctx.arc(bx, by, 10, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  ctx.fillStyle = '#8aa0b8'
  ctx.font = '10px "IBM Plex Mono", monospace'
  ctx.fillText('N', cx - 4, cy - r + 12)
}
