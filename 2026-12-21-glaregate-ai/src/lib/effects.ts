import { BLUR_RADIUS_X, BLUR_RADIUS_Y, CRUSH_GAIN, CRUSH_LEVEL } from './constants'

function clampIndex(value: number, max: number): number {
  if (value < 0) return 0
  if (value > max) return max
  return value
}

export function boxBlurHorizontal(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number,
): void {
  if (radius <= 0) {
    if (dst !== src) dst.set(src)
    return
  }
  const div = radius * 2 + 1
  for (let y = 0; y < h; y++) {
    const row = y * w * 4
    let sumR = 0
    let sumG = 0
    let sumB = 0
    for (let k = -radius; k <= radius; k++) {
      const x = clampIndex(k, w - 1)
      const i = row + x * 4
      sumR += src[i]
      sumG += src[i + 1]
      sumB += src[i + 2]
    }
    for (let x = 0; x < w; x++) {
      const o = row + x * 4
      dst[o] = sumR / div
      dst[o + 1] = sumG / div
      dst[o + 2] = sumB / div
      dst[o + 3] = 255
      const removeX = clampIndex(x - radius, w - 1)
      const addX = clampIndex(x + radius + 1, w - 1)
      const ir = row + removeX * 4
      const ia = row + addX * 4
      sumR += src[ia] - src[ir]
      sumG += src[ia + 1] - src[ir + 1]
      sumB += src[ia + 2] - src[ir + 2]
    }
  }
}

export function boxBlurVertical(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  w: number,
  h: number,
  radius: number,
): void {
  if (radius <= 0) {
    if (dst !== src) dst.set(src)
    return
  }
  const div = radius * 2 + 1
  for (let x = 0; x < w; x++) {
    let sumR = 0
    let sumG = 0
    let sumB = 0
    for (let k = -radius; k <= radius; k++) {
      const y = clampIndex(k, h - 1)
      const i = (y * w + x) * 4
      sumR += src[i]
      sumG += src[i + 1]
      sumB += src[i + 2]
    }
    for (let y = 0; y < h; y++) {
      const o = (y * w + x) * 4
      dst[o] = sumR / div
      dst[o + 1] = sumG / div
      dst[o + 2] = sumB / div
      dst[o + 3] = 255
      const removeY = clampIndex(y - radius, h - 1)
      const addY = clampIndex(y + radius + 1, h - 1)
      const ir = (removeY * w + x) * 4
      const ia = (addY * w + x) * 4
      sumR += src[ia] - src[ir]
      sumG += src[ia + 1] - src[ir + 1]
      sumB += src[ia + 2] - src[ir + 2]
    }
  }
}

/** Directional box blur on the live frame buffer. The analyzer reads the result. */
export function applyMotionBlur(ctx: CanvasRenderingContext2D, tmp: Uint8ClampedArray): void {
  const w = ctx.canvas.width
  const h = ctx.canvas.height
  const image = ctx.getImageData(0, 0, w, h)
  boxBlurHorizontal(image.data, tmp, w, h, BLUR_RADIUS_X)
  boxBlurVertical(tmp, image.data, w, h, BLUR_RADIUS_Y)
  ctx.putImageData(image, 0, 0)
}

function crush(value: number, scale: number): number {
  const lifted = value - CRUSH_LEVEL
  if (lifted <= 0) return 0
  const next = lifted * CRUSH_GAIN * scale
  if (next < 0) return 0
  if (next > 255) return 255
  return next
}

export function crushBuffer(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = crush(data[i], 1)
    data[i + 1] = crush(data[i + 1], 0.97)
    data[i + 2] = crush(data[i + 2], 0.9)
  }
}

/** Real underexposure: shadows clip and midtones fall. Same pixels are analyzed. */
export function applyLowLight(ctx: CanvasRenderingContext2D): void {
  const w = ctx.canvas.width
  const h = ctx.canvas.height
  const image = ctx.getImageData(0, 0, w, h)
  crushBuffer(image.data)
  ctx.putImageData(image, 0, 0)
}

/**
 * Specular glare as saturated white hotspots plus a reflection streak.
 * Cores are pushed to the rail so the hotspot detector has real clipped pixels.
 */
export function paintSpecularGlare(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const spots = [
    { x: w * 0.7, y: h * 0.4, rx: 130, ry: 78, core: 0.42 },
    { x: w * 0.36, y: h * 0.7, rx: 150, ry: 52, core: 0.46 },
    { x: w * 0.78, y: h * 0.66, rx: 70, ry: 86, core: 0.4 },
  ]

  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const spot of spots) {
    const gradient = ctx.createRadialGradient(spot.x, spot.y, 2, spot.x, spot.y, Math.max(spot.rx, spot.ry))
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.42, 'rgba(255,255,255,0.82)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.beginPath()
    ctx.ellipse(spot.x, spot.y, spot.rx, spot.ry, -0.35, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.translate(w * 0.52, h * 0.58)
  ctx.rotate(-0.42)
  const streak = ctx.createLinearGradient(-w * 0.38, 0, w * 0.38, 0)
  streak.addColorStop(0, 'rgba(255,255,255,0)')
  streak.addColorStop(0.5, 'rgba(255,255,255,0.7)')
  streak.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = streak
  ctx.fillRect(-w * 0.4, -16, w * 0.8, 32)
  ctx.restore()

  ctx.save()
  ctx.fillStyle = 'rgba(255,255,255,0.97)'
  for (const spot of spots) {
    ctx.beginPath()
    ctx.ellipse(spot.x, spot.y, spot.rx * spot.core, spot.ry * spot.core, -0.35, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
