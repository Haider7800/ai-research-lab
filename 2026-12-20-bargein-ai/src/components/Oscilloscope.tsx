import { useEffect, useRef } from 'react'
import type { DebateState } from '../types'

interface OscilloscopeProps {
  waveform: Float32Array<ArrayBuffer>
  dbfs: number
  thresholdDb: number
  vadSpeech: boolean
  state: DebateState
}

const STATE_COLOR: Record<DebateState, string> = {
  IDLE: '#a1a1aa',
  BOT_SPEAKING: '#22d3ee',
  BARGE_IN_CUT: '#fb7185',
  USER_SPEAKING: '#34d399',
  ENDPOINTING: '#fbbf24',
}

export function Oscilloscope({ waveform, dbfs, thresholdDb, vadSpeech, state }: OscilloscopeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const propsRef = useRef({ waveform, dbfs, thresholdDb, vadSpeech, state })

  useEffect(() => {
    propsRef.current = { waveform, dbfs, thresholdDb, vadSpeech, state }
  }, [waveform, dbfs, thresholdDb, vadSpeech, state])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const draw = () => {
      const { waveform: wave, dbfs: level, thresholdDb: threshold, vadSpeech: speech, state: current } = propsRef.current
      const dpr = window.devicePixelRatio || 1
      const width = canvas.clientWidth
      const height = canvas.clientHeight
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr)
        canvas.height = Math.floor(height * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#09090b'
      ctx.fillRect(0, 0, width, height)

      const meterW = 28
      const plotW = width - meterW - 18
      const mid = height / 2

      ctx.strokeStyle = '#27272a'
      ctx.lineWidth = 1
      for (let x = 0; x < plotW; x += 32) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, height)
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.moveTo(0, mid)
      ctx.lineTo(plotW, mid)
      ctx.stroke()

      ctx.strokeStyle = speech ? '#34d399' : '#22d3ee'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      const n = wave.length
      for (let i = 0; i < n; i += 1) {
        const x = (i / Math.max(1, n - 1)) * plotW
        const y = mid - (wave[i] ?? 0) * (height * 0.42)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()

      const meterX = width - meterW - 6
      ctx.fillStyle = '#18181b'
      ctx.fillRect(meterX, 8, meterW, height - 16)

      const dbToY = (db: number) => {
        const clamped = Math.max(-60, Math.min(0, db))
        return 8 + ((0 - clamped) / 60) * (height - 16)
      }
      const levelY = dbToY(level)
      const threshY = dbToY(threshold)
      const meterBottom = height - 8
      ctx.fillStyle = level >= threshold ? '#34d399' : '#22d3ee'
      ctx.fillRect(meterX + 4, levelY, meterW - 8, Math.max(0, meterBottom - levelY))

      ctx.setLineDash([4, 3])
      ctx.strokeStyle = '#fbbf24'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(meterX - 4, threshY)
      ctx.lineTo(meterX + meterW + 2, threshY)
      ctx.stroke()
      ctx.setLineDash([])

      ctx.fillStyle = STATE_COLOR[current]
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.fillText(`${level.toFixed(1)} dBFS`, 10, 16)
      ctx.fillStyle = '#fbbf24'
      ctx.fillText(`VAD ${threshold.toFixed(0)} dB`, 10, 30)

      raf = requestAnimationFrame(draw)
    }

    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className="h-[196px] w-full rounded-lg border border-zinc-800 bg-zinc-950"
      aria-label="Acoustic VAD oscilloscope"
    />
  )
}
