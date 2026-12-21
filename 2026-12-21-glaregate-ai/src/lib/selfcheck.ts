import { DARK_CLIP_Y } from './constants'
import { boxBlurHorizontal, boxBlurVertical, crushBuffer } from './effects'
import { evaluateGate } from './gate'
import { analyzePixels, createScratch, type PixelMetrics } from './metrics'
import { DEFAULT_THRESHOLDS } from './constants'

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`GlareGate self-check failed: ${message}`)
}

function solid(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = 255
  }
  return data
}

function measure(data: Uint8ClampedArray, w: number, h: number): PixelMetrics {
  return analyzePixels(data, createScratch(w, h))
}

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b
}

function fakeMetrics(partial: Partial<PixelMetrics>): PixelMetrics {
  return {
    sharpness: 1200,
    glarePct: 0,
    darkClipPct: 0,
    brightClipPct: 0,
    meanY: 140,
    glareCount: 0,
    pixelCount: 1,
    histogram: new Uint32Array(32),
    glareMask: new Uint8Array(1),
    edgeMag: new Uint16Array(1),
    width: 1,
    height: 1,
    ...partial,
  }
}

/** Startup invariants. A stubbed pipeline cannot pass these. */
export function runSelfCheck(): void {
  const flat = measure(solid(48, 48, 128, 128, 128), 48, 48)
  assert(flat.sharpness < 1e-6, `flat sharpness was ${flat.sharpness}`)
  assert(flat.glarePct === 0, `flat glare was ${flat.glarePct}`)
  assert(flat.darkClipPct === 0 && flat.brightClipPct === 0, 'flat image clipped')
  assert(flat.histogram[16] === 48 * 48, `flat histogram bin was ${flat.histogram[16]}`)
  assert(Math.abs(flat.meanY - 128) < 1e-6, `flat mean was ${flat.meanY}`)

  const black = measure(solid(32, 32, 0, 0, 0), 32, 32)
  assert(black.darkClipPct === 100, `black dark clip was ${black.darkClipPct}`)
  assert(black.sharpness < 1e-6, 'black image was not flat')

  const white = measure(solid(32, 32, 255, 255, 255), 32, 32)
  assert(white.brightClipPct === 100, `white bright clip was ${white.brightClipPct}`)
  assert(white.glarePct > 99, `white glare was ${white.glarePct}`)

  const checker = new Uint8ClampedArray(32 * 32 * 4)
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const v = (x + y) % 2 === 0 ? 255 : 0
      const i = (y * 32 + x) * 4
      checker[i] = checker[i + 1] = checker[i + 2] = v
      checker[i + 3] = 255
    }
  }
  const sharp = measure(checker, 32, 32)
  assert(sharp.sharpness > 1000, `checker sharpness was ${sharp.sharpness}`)
  assert(sharp.glarePct < 1, `checker was mistaken for glare (${sharp.glarePct})`)

  const speck = solid(64, 64, 180, 180, 180)
  const speckAt = (32 * 64 + 32) * 4
  speck[speckAt] = speck[speckAt + 1] = speck[speckAt + 2] = 255
  const speckMetrics = measure(speck, 64, 64)
  assert(speckMetrics.glareCount === 0, `single saturated pixel counted as glare (${speckMetrics.glareCount})`)

  const line = solid(64, 64, 180, 180, 180)
  for (let x = 8; x < 56; x++) {
    for (let y = 31; y < 34; y++) {
      const i = (y * 64 + x) * 4
      line[i] = line[i + 1] = line[i + 2] = 255
    }
  }
  const lineMetrics = measure(line, 64, 64)
  assert(lineMetrics.glareCount === 0, `thin stroke counted as glare (${lineMetrics.glareCount})`)

  const blob = solid(80, 80, 180, 180, 180)
  for (let y = 28; y < 52; y++) {
    for (let x = 28; x < 52; x++) {
      const i = (y * 80 + x) * 4
      blob[i] = blob[i + 1] = blob[i + 2] = 255
    }
  }
  const blobMetrics = measure(blob, 80, 80)
  assert(blobMetrics.glarePct > 2, `hotspot glare was only ${blobMetrics.glarePct}`)
  assert(blobMetrics.glarePct < 20, `hotspot glare was too wide (${blobMetrics.glarePct})`)

  const yellow = solid(48, 48, 255, 220, 0)
  const yellowMetrics = measure(yellow, 48, 48)
  assert(yellowMetrics.glarePct === 0, 'chromatic yellow counted as specular glare')

  const impulse = new Uint8ClampedArray(7 * 4)
  for (let x = 0; x < 7; x++) impulse[x * 4 + 3] = 255
  impulse[3 * 4] = impulse[3 * 4 + 1] = impulse[3 * 4 + 2] = 255
  const blurred = new Uint8ClampedArray(impulse.length)
  boxBlurHorizontal(impulse, blurred, 7, 1, 1)
  assert(blurred[3 * 4] === 85, `horizontal blur center was ${blurred[3 * 4]}`)
  assert(blurred[2 * 4] === 85 && blurred[4 * 4] === 85, 'horizontal blur did not spread')
  assert(blurred[0] === 0 && blurred[6 * 4] === 0, 'horizontal blur leaked to the far edge')

  const column = new Uint8ClampedArray(7 * 4)
  for (let y = 0; y < 7; y++) column[y * 4 + 3] = 255
  column[3 * 4] = column[3 * 4 + 1] = column[3 * 4 + 2] = 255
  const vblur = new Uint8ClampedArray(column.length)
  boxBlurVertical(column, vblur, 1, 7, 1)
  assert(vblur[3 * 4] === 85 && vblur[2 * 4] === 85, 'vertical blur did not spread')

  const crushed = new Uint8ClampedArray([215, 204, 182, 255, 42, 53, 72, 255])
  crushBuffer(crushed)
  const paperY = luminance(crushed[0], crushed[1], crushed[2])
  const bgY = luminance(crushed[4], crushed[5], crushed[6])
  assert(paperY > 20, `crushed paper was too dark (${paperY})`)
  assert(bgY <= DARK_CLIP_Y, `crushed background did not clip (${bgY})`)

  const pass = evaluateGate(fakeMetrics({ sharpness: 1200, glarePct: 0.2 }), DEFAULT_THRESHOLDS)
  assert(pass.decision === 'PASS', `expected PASS, got ${pass.decision}`)

  const glare = evaluateGate(
    fakeMetrics({ sharpness: 1200, glarePct: 18.4 }),
    { ...DEFAULT_THRESHOLDS, maxGlarePct: 8 },
  )
  assert(
    glare.message === 'REJECT · Glare 18.4% > 8.0% — inference skipped',
    `glare reject message was ${glare.message}`,
  )

  const warn = evaluateGate(
    fakeMetrics({ sharpness: 1200, glarePct: 6.5 }),
    { ...DEFAULT_THRESHOLDS, maxGlarePct: 8 },
  )
  assert(warn.decision === 'WARN', `expected WARN, got ${warn.decision}`)
}
