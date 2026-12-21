import type { AnalysisResult, GateStatus, PrimaryGate, Thresholds, Verdict } from '../types.ts'

interface RawMetrics {
  sharpness: number
  glarePct: number
  skewDeg: number
  framingSafe: boolean
  marginMinPct: number
  meanLuma: number
  darkClipPct: number
  brightClipPct: number
  dynamicRange: number
}

export function classifyGates(
  metrics: RawMetrics,
  thresholds: Thresholds,
): AnalysisResult['gates'] {
  return {
    sharpness: sharpnessStatus(metrics.sharpness, thresholds.sharpnessMin),
    glare: glareStatus(metrics.glarePct, thresholds.glareMaxPct),
    skew: skewStatus(metrics.skewDeg, metrics.framingSafe, thresholds.skewMaxDeg),
    exposure: exposureStatus(metrics),
  }
}

function sharpnessStatus(value: number, min: number): GateStatus {
  if (value < min) return 'fail'
  if (value < min * 1.4) return 'warn'
  return 'pass'
}

function glareStatus(value: number, max: number): GateStatus {
  if (value > max) return 'fail'
  if (value > max * 0.6) return 'warn'
  return 'pass'
}

function skewStatus(skew: number, framingSafe: boolean, max: number): GateStatus {
  if (!framingSafe || skew > max) return 'fail'
  if (skew > max * 0.6) return 'warn'
  return 'pass'
}

function exposureStatus(metrics: RawMetrics): GateStatus {
  const meanFail = metrics.meanLuma < 48 || metrics.meanLuma > 215
  const meanWarn = metrics.meanLuma < 62 || metrics.meanLuma > 195
  const darkFail = metrics.darkClipPct > 32
  const darkWarn = metrics.darkClipPct > 16
  const brightFail = metrics.brightClipPct > 32
  const brightWarn = metrics.brightClipPct > 16
  const rangeFail = metrics.dynamicRange < 20
  const rangeWarn = metrics.dynamicRange < 34
  if (meanFail || darkFail || brightFail || rangeFail) return 'fail'
  if (meanWarn || darkWarn || brightWarn || rangeWarn) return 'warn'
  return 'pass'
}

export function combineVerdict(gates: AnalysisResult['gates']): Verdict {
  const values = [gates.sharpness, gates.glare, gates.skew, gates.exposure]
  if (values.includes('fail')) return 'REJECT'
  if (values.includes('warn')) return 'WARN'
  return 'PASS'
}

export function pickPrimary(
  metrics: RawMetrics,
  gates: AnalysisResult['gates'],
): PrimaryGate {
  const starved = metrics.meanLuma < 55 || metrics.darkClipPct > 28
  if (gates.exposure === 'fail' && starved) return 'exposure'
  if (gates.glare === 'fail') return 'glare'
  if (gates.sharpness === 'fail') return 'sharpness'
  if (gates.skew === 'fail') return 'skew'
  if (gates.exposure === 'fail') return 'exposure'
  if (gates.sharpness === 'warn') return 'sharpness'
  if (gates.glare === 'warn') return 'glare'
  if (gates.skew === 'warn') return 'skew'
  if (gates.exposure === 'warn') return 'exposure'
  return 'none'
}

export function roast(metrics: RawMetrics, primary: PrimaryGate, verdict: Verdict): string {
  if (verdict === 'PASS') {
    return 'Crisp frame locked! Cleared for OCR/VLM.'
  }
  if (primary === 'glare') {
    return `Specular flashbang detected (${metrics.glarePct.toFixed(1)}% glare) — tilt 15° off-axis.`
  }
  if (primary === 'sharpness') {
    return `Motion blur fail — looks like you shot this from a moving rickshaw. Laplacian ${metrics.sharpness.toFixed(0)}.`
  }
  if (primary === 'skew') {
    if (!metrics.framingSafe && metrics.skewDeg <= 8) {
      return `Framing margin collapsed (${metrics.marginMinPct.toFixed(1)}% min) — the card is leaving the frame.`
    }
    return `Skew ${metrics.skewDeg.toFixed(1)}° — square the document, not the vibe. Margin ${metrics.marginMinPct.toFixed(1)}%.`
  }
  if (primary === 'exposure') {
    return `Low-light underexposure — mean luma ${metrics.meanLuma.toFixed(0)}. This is a document, not a noir film.`
  }
  return 'Borderline gate — I would hold the OCR call until this settles.'
}

export function frameScore(metrics: RawMetrics, thresholds: Thresholds, framingSafe: boolean): number {
  const sharp = clamp(metrics.sharpness / (thresholds.sharpnessMin * 4))
  const glare = clamp(1 - metrics.glarePct / 100)
  const skew = clamp(1 - metrics.skewDeg / 45)
  const mid = 128
  const expo = clamp(1 - Math.abs(metrics.meanLuma - mid) / mid)
  const range = clamp(metrics.dynamicRange / 100)
  const frame = framingSafe ? 1 : 0.35
  return (
    100 *
    (0.34 * sharp + 0.18 * glare + 0.16 * skew + 0.16 * (0.65 * expo + 0.35 * range) + 0.16 * frame)
  )
}

function clamp(value: number): number {
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}
