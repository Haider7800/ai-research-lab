import type { Thresholds } from './types'

export const FRAME_W = 960
export const FRAME_H = 540
export const ANALYSIS_W = 480
export const ANALYSIS_H = 270

/** Luminance at or below this value counts as a crushed / dark-clipped sample. */
export const DARK_CLIP_Y = 8
/** Luminance at or above this value counts as a bright-clipped sample. */
export const BRIGHT_CLIP_Y = 250

/** Near-saturated, near-achromatic pixels are glare candidates. */
export const GLARE_Y = 246
export const GLARE_CHROMA_MAX = 14
/** Hotspot test: candidate density inside a (2R+1) window. Rejects thin text. */
export const GLARE_RADIUS = 11
export const GLARE_DENSITY = 0.58

/** Separable box blur used by the motion-blur failure mode, in source pixels. */
export const BLUR_RADIUS_X = 18
export const BLUR_RADIUS_Y = 2

/** Low-light failure mode: subtract a black level, then apply gain per channel. */
export const CRUSH_LEVEL = 40
export const CRUSH_GAIN = 0.2

/** Absolute Laplacian magnitude that paints as an edge in the overlay. */
export const EDGE_MIN = 90
/** Mean |Laplacian| below this marks a block as soft (motion-blur field). */
export const SOFT_BLOCK_MAX = 16

export const WARN_SHARP_FACTOR = 1.35
export const WARN_PCT_FACTOR = 0.72

export const DEFAULT_THRESHOLDS: Thresholds = {
  minSharpness: 400,
  maxGlarePct: 8,
  maxDarkClipPct: 18,
  maxBrightClipPct: 20,
}

export const CYCLE_MS = 2400
export const UI_INTERVAL_MS = 100
export const REJECT_LOG_INTERVAL_MS = 1500

export const DEMO_MODES = [
  { id: 'clean', label: 'Clean Sharp', chip: 'CLEAN SHARP', hint: 'In-focus label with crisp text and barcode' },
  { id: 'blur', label: 'Motion Blur', chip: 'MOTION BLUR', hint: 'Directional smear, as if the camera moved' },
  { id: 'glare', label: 'Harsh Glare', chip: 'HARSH GLARE', hint: 'Specular hotspots blown toward white' },
  { id: 'dark', label: 'Low-Light Dark', chip: 'LOW-LIGHT', hint: 'Underexposed frame with crushed shadows' },
] as const
