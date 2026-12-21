import { WARN_PCT_FACTOR, WARN_SHARP_FACTOR } from './constants'
import { formatPct, formatSharpness } from './format'
import type { PixelMetrics } from './metrics'
import type { Band, Decision, MetricKey, Thresholds } from './types'

export type GateResult = {
  decision: Decision
  detail: string
  message: string
  cause: MetricKey | null
}

type Issue = {
  key: MetricKey
  severity: 'soft' | 'hard'
  excess: number
  text: string
}

const PRIORITY: MetricKey[] = ['glare', 'sharpness', 'dark', 'bright']

export function sharpnessBand(value: number, floor: number): Band {
  if (value < floor) return 'bad'
  if (value < floor * WARN_SHARP_FACTOR) return 'warn'
  return 'ok'
}

export function percentBand(value: number, limit: number): Band {
  if (value > limit) return 'bad'
  if (value > limit * WARN_PCT_FACTOR) return 'warn'
  return 'ok'
}

function pick(issues: Issue[]): Issue | null {
  if (issues.length === 0) return null
  const ranked = issues.slice().sort((a, b) => {
    if (b.excess !== a.excess) return b.excess - a.excess
    return PRIORITY.indexOf(a.key) - PRIORITY.indexOf(b.key)
  })
  return ranked[0] ?? null
}

export function evaluateGate(metrics: PixelMetrics, thresholds: Thresholds): GateResult {
  const issues: Issue[] = []

  const sharpBand = sharpnessBand(metrics.sharpness, thresholds.minSharpness)
  if (sharpBand === 'bad') {
    issues.push({
      key: 'sharpness',
      severity: 'hard',
      excess: (thresholds.minSharpness - metrics.sharpness) / Math.max(thresholds.minSharpness, 1),
      text: `Sharpness ${formatSharpness(metrics.sharpness)} < ${formatSharpness(thresholds.minSharpness)}`,
    })
  } else if (sharpBand === 'warn') {
    const warnFloor = thresholds.minSharpness * WARN_SHARP_FACTOR
    issues.push({
      key: 'sharpness',
      severity: 'soft',
      excess: (warnFloor - metrics.sharpness) / Math.max(warnFloor, 1),
      text: `Sharpness ${formatSharpness(metrics.sharpness)} near floor ${formatSharpness(thresholds.minSharpness)}`,
    })
  }

  const pushPercent = (key: MetricKey, label: string, value: number, limit: number) => {
    const band = percentBand(value, limit)
    if (band === 'bad') {
      issues.push({
        key,
        severity: 'hard',
        excess: (value - limit) / Math.max(limit, 0.1),
        text: `${label} ${formatPct(value)} > ${formatPct(limit)}`,
      })
    } else if (band === 'warn') {
      issues.push({
        key,
        severity: 'soft',
        excess: (value - limit * WARN_PCT_FACTOR) / Math.max(limit, 0.1),
        text: `${label} ${formatPct(value)} near ${formatPct(limit)}`,
      })
    }
  }

  pushPercent('glare', 'Glare', metrics.glarePct, thresholds.maxGlarePct)
  pushPercent('dark', 'Dark clip', metrics.darkClipPct, thresholds.maxDarkClipPct)
  pushPercent('bright', 'Bright clip', metrics.brightClipPct, thresholds.maxBrightClipPct)

  const hard = issues.filter((issue) => issue.severity === 'hard')
  const decision: Decision = hard.length > 0 ? 'REJECT' : issues.length > 0 ? 'WARN' : 'PASS'
  const chosen = pick(hard.length > 0 ? hard : issues)

  if (decision === 'PASS' || !chosen) {
    return {
      decision: 'PASS',
      detail: 'Cleared for downstream inference',
      message: 'PASS · All metrics inside the gate — cleared for inference',
      cause: null,
    }
  }

  if (decision === 'REJECT') {
    return {
      decision,
      detail: `${chosen.text} — inference skipped`,
      message: `REJECT · ${chosen.text} — inference skipped`,
      cause: chosen.key,
    }
  }

  return {
    decision,
    detail: `${chosen.text} — borderline`,
    message: `WARN · ${chosen.text} — borderline`,
    cause: chosen.key,
  }
}
