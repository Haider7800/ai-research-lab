import type { ScenarioId } from '../types.ts'

const CARD_W = 920
const CARD_H = 580

/**
 * Synthetic camera feed. The card is painted once; each frame only
 * composites it, then applies a real pixel effect for the active scenario.
 * Motion blur is a horizontal box convolution. Glare is a white low-chroma
 * hotspot. Low light is a per-pixel exposure crush. Tilt is an actual
 * rotated, clipped draw. Nothing here writes CV metrics.
 */
export class DemoFeed {
  private readonly card: HTMLCanvasElement
  private blurA: Uint8ClampedArray | null = null
  private blurB: Uint8ClampedArray | null = null

  constructor() {
    this.card = document.createElement('canvas')
    this.card.width = CARD_W
    this.card.height = CARD_H
    const ctx = this.card.getContext('2d')
    if (!ctx) throw new Error('Could not create the synthetic document.')
    paintIdCard(ctx, CARD_W, CARD_H)
  }

  draw(ctx: CanvasRenderingContext2D, scenario: ScenarioId, timeMs: number): void {
    const w = ctx.canvas.width
    const h = ctx.canvas.height
    ctx.fillStyle = '#101826'
    ctx.fillRect(0, 0, w, h)

    const shakeX = Math.sin(timeMs * 0.011) * 2.6 + Math.sin(timeMs * 0.029) * 1.1
    const shakeY = Math.cos(timeMs * 0.013) * 1.9
    const shakeR = Math.sin(timeMs * 0.009) * 0.006

    ctx.save()
    if (scenario === 'tilt') {
      ctx.translate(w * 0.74 + shakeX, h * 0.62 + shakeY)
      ctx.rotate((22 * Math.PI) / 180 + shakeR)
      ctx.drawImage(this.card, -470, -300, 940, 593)
    } else {
      ctx.translate(w / 2 + 16 + shakeX, 292 + shakeY)
      ctx.rotate(shakeR)
      ctx.drawImage(this.card, -400, -232, 800, 464)
    }
    ctx.restore()

    if (scenario === 'glare') paintGlare(ctx, w, h, timeMs)
    if (scenario === 'blur') this.applyMotionBlur(ctx)
    if (scenario === 'dark') this.applyLowLight(ctx, 0.12)
  }

  /**
   * Directional motion blur: a long horizontal box convolution plus a
   * shorter vertical pass so both horizontal and vertical edges smear.
   * Horizontal-only blur leaves horizontal card rules sharp, which keeps
   * Laplacian variance above the gate.
   */
  private applyMotionBlur(ctx: CanvasRenderingContext2D): void {
    const w = ctx.canvas.width
    const h = ctx.canvas.height
    const image = ctx.getImageData(0, 0, w, h)
    const src = image.data
    const needed = src.length
    if (!this.blurA || this.blurA.length !== needed) {
      this.blurA = new Uint8ClampedArray(needed)
      this.blurB = new Uint8ClampedArray(needed)
    }
    this.blurA.set(src)
    boxBlurHorizontal(this.blurA, this.blurB!, w, h, 42)
    boxBlurVertical(this.blurB!, this.blurA, w, h, 16)
    image.data.set(this.blurA)
    ctx.putImageData(image, 0, 0)
  }

  private applyLowLight(ctx: CanvasRenderingContext2D, gain: number): void {
    const w = ctx.canvas.width
    const h = ctx.canvas.height
    const image = ctx.getImageData(0, 0, w, h)
    const data = image.data
    for (let i = 0; i < data.length; i += 4) {
      const noise = ((i * 13) % 9) - 4
      data[i] = clampByte(data[i] * gain + noise)
      data[i + 1] = clampByte(data[i + 1] * gain * 0.96 + noise)
      data[i + 2] = clampByte(data[i + 2] * gain * 1.08 + noise)
    }
    ctx.putImageData(image, 0, 0)
  }
}

function paintGlare(ctx: CanvasRenderingContext2D, w: number, h: number, timeMs: number): void {
  const cx = w * 0.6
  const cy = h * 0.4
  const pulse = 1 + 0.025 * Math.sin(timeMs * 0.005)
  const gradient = ctx.createRadialGradient(cx, cy, 18, cx, cy, 320 * pulse)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.42, 'rgba(255,255,255,0.96)')
  gradient.addColorStop(0.62, 'rgba(255,236,205,0.45)')
  gradient.addColorStop(0.82, 'rgba(255,196,120,0.16)')
  gradient.addColorStop(1, 'rgba(255,180,80,0)')
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.ellipse(cx, cy, 250 * pulse, 170 * pulse, -0.35, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.ellipse(cx, cy, 168, 112, -0.35, 0, Math.PI * 2)
  ctx.fill()
}

function boxBlurHorizontal(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const windowSize = radius * 2 + 1
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    let r = 0
    let g = 0
    let b = 0
    for (let k = -radius; k <= radius; k++) {
      const x = k < 0 ? 0 : k >= width ? width - 1 : k
      const p = row + x * 4
      r += src[p]
      g += src[p + 1]
      b += src[p + 2]
    }
    for (let x = 0; x < width; x++) {
      const p = row + x * 4
      dst[p] = r / windowSize
      dst[p + 1] = g / windowSize
      dst[p + 2] = b / windowSize
      dst[p + 3] = 255
      const addX = Math.min(width - 1, x + radius + 1)
      const remX = Math.max(0, x - radius)
      const ai = row + addX * 4
      const ri = row + remX * 4
      r += src[ai] - src[ri]
      g += src[ai + 1] - src[ri + 1]
      b += src[ai + 2] - src[ri + 2]
    }
  }
}

function boxBlurVertical(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const windowSize = radius * 2 + 1
  for (let x = 0; x < width; x++) {
    let r = 0
    let g = 0
    let b = 0
    for (let k = -radius; k <= radius; k++) {
      const y = k < 0 ? 0 : k >= height ? height - 1 : k
      const p = (y * width + x) * 4
      r += src[p]
      g += src[p + 1]
      b += src[p + 2]
    }
    for (let y = 0; y < height; y++) {
      const p = (y * width + x) * 4
      dst[p] = r / windowSize
      dst[p + 1] = g / windowSize
      dst[p + 2] = b / windowSize
      dst[p + 3] = 255
      const addY = Math.min(height - 1, y + radius + 1)
      const remY = Math.max(0, y - radius)
      const ai = (addY * width + x) * 4
      const ri = (remY * width + x) * 4
      r += src[ai] - src[ri]
      g += src[ai + 1] - src[ri + 1]
      b += src[ai + 2] - src[ri + 2]
    }
  }
}

function clampByte(value: number): number {
  if (value < 0) return 0
  if (value > 255) return 255
  return value
}

function paintIdCard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h)
  roundedRect(ctx, 0, 0, w, h, 28)
  ctx.clip()

  const bg = ctx.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, '#d7e1ee')
  bg.addColorStop(0.55, '#c9d6e6')
  bg.addColorStop(1, '#d3deec')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  ctx.save()
  ctx.strokeStyle = 'rgba(90, 118, 150, 0.28)'
  ctx.lineWidth = 1
  for (let y = 18; y < h; y += 6) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y + Math.sin(y * 0.08) * 2)
    ctx.stroke()
  }
  ctx.restore()

  ctx.fillStyle = '#16324f'
  ctx.fillRect(0, 0, w, 86)
  ctx.fillStyle = '#1f4b73'
  ctx.fillRect(0, 86, w, 6)

  ctx.fillStyle = '#d7e6f5'
  ctx.font = '700 28px Inter, "Liberation Sans", sans-serif'
  ctx.fillText('AURORA COMMONWEALTH', 36, 38)
  ctx.fillStyle = '#8fb4d4'
  ctx.font = '600 16px Inter, "Liberation Sans", sans-serif'
  ctx.fillText('NATIONAL IDENTITY CARD', 36, 64)
  ctx.textAlign = 'right'
  ctx.fillStyle = '#9fd0ea'
  ctx.font = '700 18px "JetBrains Mono", "Liberation Mono", monospace'
  ctx.fillText('AG-2048', w - 36, 40)
  ctx.font = '500 13px Inter, "Liberation Sans", sans-serif'
  ctx.fillStyle = '#8fb4d4'
  ctx.fillText('SPECIMEN', w - 36, 64)
  ctx.textAlign = 'left'

  drawPortrait(ctx, 36, 116, 196, 248)
  drawChip(ctx, 258, 122)

  const fields: [string, string][] = [
    ['SURNAME', 'VOSS'],
    ['GIVEN NAMES', 'MIRA ELENA'],
    ['NATIONALITY', 'AURORA'],
    ['DATE OF BIRTH', '12 MAR 1994'],
    ['DOCUMENT NO.', 'AG-2048-7781'],
    ['EXPIRY', '11 MAR 2032'],
  ]
  fields.forEach((field, index) => {
    const col = index < 3 ? 0 : 1
    const row = index % 3
    const x = 360 + col * 270
    const y = 128 + row * 78
    ctx.fillStyle = '#5d7694'
    ctx.font = '700 12px Inter, "Liberation Sans", sans-serif'
    ctx.fillText(field[0], x, y)
    ctx.fillStyle = '#17283c'
    ctx.font = '700 22px Inter, "Liberation Sans", sans-serif'
    ctx.fillText(field[1], x, y + 28)
    ctx.strokeStyle = 'rgba(23, 40, 60, 0.35)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(x, y + 38)
    ctx.lineTo(x + 220, y + 38)
    ctx.stroke()
  })

  drawHologram(ctx, 790, 250, 72)

  ctx.fillStyle = '#d5deea'
  ctx.fillRect(36, 390, 848, 52)
  let barX = 44
  let seed = 11
  while (barX < 870) {
    seed = (seed * 17 + 5) % 29
    const bw = 4 + (seed % 5)
    if (seed % 2 === 0) {
      ctx.fillStyle = '#142033'
      ctx.fillRect(barX, 396, bw, 40)
    }
    barX += bw + 2
  }

  ctx.fillStyle = '#1a2c42'
  ctx.font = '600 18px "JetBrains Mono", "Liberation Mono", monospace'
  ctx.fillText('P<AURVOSS<<MIRA<ELENA<<<<<<<<<<<<<<<<<<<<', 36, 478)
  ctx.fillText('AG204877814AUR9403124F3203117<<<<<<<<<<06', 36, 506)

  ctx.strokeStyle = '#1b3a5f'
  ctx.lineWidth = 10
  roundedRect(ctx, 5, 5, w - 10, h - 10, 24)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'
  ctx.lineWidth = 2
  roundedRect(ctx, 18, 18, w - 36, h - 36, 18)
  ctx.stroke()
}

function drawPortrait(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save()
  ctx.fillStyle = '#c8b59a'
  ctx.fillRect(x, y, w, h)
  const wash = ctx.createLinearGradient(x, y, x, y + h)
  wash.addColorStop(0, '#d9c7ad')
  wash.addColorStop(1, '#b7a48c')
  ctx.fillStyle = wash
  ctx.fillRect(x, y, w, h)

  const cx = x + w / 2
  ctx.fillStyle = '#243044'
  ctx.beginPath()
  ctx.ellipse(cx, y + h - 8, 78, 46, 0, Math.PI, 0)
  ctx.fill()
  ctx.fillStyle = '#31445c'
  ctx.fillRect(x + 28, y + h - 78, w - 56, 36)

  ctx.fillStyle = '#e4c6a6'
  ctx.beginPath()
  ctx.ellipse(cx, y + 118, 48, 58, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = '#2c241e'
  ctx.beginPath()
  ctx.ellipse(cx, y + 92, 50, 42, 0, Math.PI, Math.PI * 2)
  ctx.fill()
  ctx.fillRect(x + 50, y + 78, 96, 28)

  ctx.fillStyle = '#2a211c'
  ctx.beginPath()
  ctx.ellipse(cx - 22, y + 118, 5, 4, 0, 0, Math.PI * 2)
  ctx.ellipse(cx + 22, y + 118, 5, 4, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#8d6b55'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(cx, y + 122)
  ctx.lineTo(cx - 4, y + 140)
  ctx.lineTo(cx + 6, y + 140)
  ctx.stroke()
  ctx.strokeStyle = '#a56d62'
  ctx.beginPath()
  ctx.moveTo(cx - 14, y + 158)
  ctx.quadraticCurveTo(cx, y + 168, cx + 16, y + 156)
  ctx.stroke()

  ctx.strokeStyle = '#1b3a5f'
  ctx.lineWidth = 4
  ctx.strokeRect(x, y, w, h)
  ctx.restore()
}

function drawChip(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  roundedRect(ctx, x, y, 86, 68, 8)
  ctx.fillStyle = '#c6a15b'
  ctx.fill()
  ctx.strokeStyle = '#8d6a2e'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.strokeStyle = '#efe0b5'
  ctx.lineWidth = 1.5
  for (let i = 0; i < 4; i++) {
    ctx.strokeRect(x + 10 + i * 4, y + 10 + i * 4, 66 - i * 8, 48 - i * 8)
  }
  ctx.beginPath()
  ctx.moveTo(x + 43, y + 8)
  ctx.lineTo(x + 43, y + 60)
  ctx.moveTo(x + 8, y + 34)
  ctx.lineTo(x + 78, y + 34)
  ctx.stroke()
}

function drawHologram(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.save()
  ctx.globalAlpha = 0.85
  ctx.strokeStyle = '#3d7ea6'
  ctx.lineWidth = 2
  for (let i = 3; i <= 5; i++) {
    ctx.beginPath()
    ctx.arc(cx, cy, r * (i / 5), 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.strokeStyle = '#67a3c7'
  ctx.beginPath()
  ctx.moveTo(cx, cy - r + 8)
  ctx.lineTo(cx + r - 10, cy + 8)
  ctx.lineTo(cx - r + 10, cy + 8)
  ctx.closePath()
  ctx.stroke()
  ctx.restore()
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
