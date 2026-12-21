const PAPER = '#d7ccb6'
const INK = '#05060a'
const NAVY = '#1b3c5e'
const RULE = 'rgba(40, 32, 22, 0.35)'

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function finderBit(x: number, y: number, n: number): boolean | null {
  const origins: Array<[number, number]> = [
    [0, 0],
    [n - 7, 0],
    [0, n - 7],
  ]
  for (const [ox, oy] of origins) {
    if (x >= ox && x < ox + 7 && y >= oy && y < oy + 7) {
      const lx = x - ox
      const ly = y - oy
      const border = lx === 0 || ly === 0 || lx === 6 || ly === 6
      const core = lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4
      return border || core
    }
  }
  return null
}

function qrModule(x: number, y: number, n: number): boolean {
  const finder = finderBit(x, y, n)
  if (finder !== null) return finder
  let hash = (x * 374761393 + y * 668265263 + 97) >>> 0
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
  return ((hash >>> 0) & 1) === 1
}

function drawQr(ctx: CanvasRenderingContext2D, x: number, y: number, module: number, n: number): void {
  const quiet = 2
  const size = (n + quiet * 2) * module
  ctx.fillStyle = '#e7dcc8'
  ctx.fillRect(x, y, size, size)
  const ox = x + quiet * module
  const oy = y + quiet * module
  ctx.fillStyle = INK
  for (let my = 0; my < n; my++) {
    for (let mx = 0; mx < n; mx++) {
      if (!qrModule(mx, my, n)) continue
      ctx.fillRect(ox + mx * module, oy + my * module, module, module)
    }
  }
}

function drawBarcode(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, maxW: number): void {
  const pattern = '211113121111221121132121112211141211131122121114121112311121411211'.repeat(2)
  let modules = 0
  for (const ch of pattern) modules += Number(ch)
  const mw = Math.max(1, Math.floor(maxW / modules))
  const total = mw * modules
  let cursor = x + Math.floor((maxW - total) / 2)
  let black = true
  ctx.fillStyle = INK
  for (const ch of pattern) {
    const width = Number(ch) * mw
    if (black) ctx.fillRect(cursor, y, width, h)
    cursor += width
    black = !black
  }
  ctx.fillStyle = INK
  ctx.font = '500 13px "IBM Plex Mono", ui-monospace, monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('NL 8841 2291 7740', x + maxW / 2, y + h + 18)
}

function drawWaves(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.strokeStyle = 'rgba(92, 72, 42, 0.16)'
  ctx.lineWidth = 1
  for (let i = 0; i < 16; i++) {
    ctx.beginPath()
    for (let px = x; px <= x + w; px += 6) {
      const py = y + 10 + i * 18 + Math.sin(px * 0.045 + i * 0.7) * 3.5
      if (px === x) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.stroke()
  }
  ctx.restore()
}

function drawFibers(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const rand = mulberry32(0x51a7e)
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  for (let i = 0; i < 420; i++) {
    const px = x + rand() * w
    const py = y + rand() * h
    const tone = rand() > 0.5 ? 'rgba(90, 70, 40, 0.08)' : 'rgba(255, 248, 230, 0.16)'
    ctx.fillStyle = tone
    ctx.fillRect(px, py, 1.4, 1.4)
  }
  ctx.restore()
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.fillStyle = '#3d4654'
  ctx.font = '600 11px "IBM Plex Sans", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x, y)
}

function body(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size = 15): void {
  ctx.fillStyle = INK
  ctx.font = `600 ${size}px "IBM Plex Sans", sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(text, x, y)
}

/** Synthetic inspection target: a shipping label with text, barcode, QR, and hard edges. */
export function drawBaseScene(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = ctx.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, '#2c384c')
  bg.addColorStop(1, '#1b2434')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  ctx.strokeStyle = 'rgba(255,255,255,0.035)'
  ctx.lineWidth = 1
  for (let y = 18; y < h; y += 28) {
    ctx.beginPath()
    ctx.moveTo(0, y + 0.5)
    ctx.lineTo(w, y + 0.5)
    ctx.stroke()
  }

  const x = 58
  const y = 28
  const cardW = 844
  const cardH = 484
  const headerH = 74

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.38)'
  ctx.shadowBlur = 28
  ctx.shadowOffsetY = 16
  roundRect(ctx, x, y, cardW, cardH, 16)
  ctx.fillStyle = PAPER
  ctx.fill()
  ctx.restore()

  ctx.save()
  roundRect(ctx, x, y, cardW, cardH, 16)
  ctx.clip()
  ctx.fillStyle = PAPER
  ctx.fillRect(x, y, cardW, cardH)
  ctx.fillStyle = NAVY
  ctx.fillRect(x, y, cardW, headerH)
  ctx.fillStyle = '#8f2e2e'
  ctx.fillRect(x, y, 12, cardH)

  ctx.fillStyle = '#e7eef6'
  ctx.font = '700 26px "IBM Plex Sans", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('NORTHLINE', x + 28, y + 36)
  ctx.font = '600 12px "IBM Plex Sans", sans-serif'
  ctx.fillStyle = '#c5d4e6'
  ctx.fillText('FREIGHT  ·  SURFACE / AIR / COLD CHAIN', x + 30, y + 58)

  ctx.strokeStyle = 'rgba(231, 238, 246, 0.7)'
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(x + cardW - 168, y + 24)
  ctx.lineTo(x + cardW - 36, y + 24)
  ctx.moveTo(x + cardW - 48, y + 18)
  ctx.lineTo(x + cardW - 36, y + 24)
  ctx.lineTo(x + cardW - 48, y + 30)
  ctx.stroke()
  ctx.fillStyle = '#e7eef6'
  ctx.font = '600 12px "IBM Plex Mono", ui-monospace, monospace'
  ctx.textAlign = 'right'
  ctx.fillText('EWR  →  OAK', x + cardW - 28, y + 52)
  ctx.restore()

  drawWaves(ctx, x + 18, y + headerH + 8, cardW - 36, cardH - headerH - 28)
  drawFibers(ctx, x + 16, y + headerH, cardW - 20, cardH - headerH)

  const left = x + 28
  label(ctx, 'BILL OF LADING', left, y + 104)
  ctx.fillStyle = INK
  ctx.font = '700 32px "IBM Plex Sans", sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText('PRO  8841 2291 7740', left, y + 142)

  ctx.strokeStyle = RULE
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(left, y + 156)
  ctx.lineTo(x + 560, y + 156)
  ctx.stroke()

  label(ctx, 'SHIP FROM', left, y + 180)
  body(ctx, 'Northline DC 4', left, y + 202, 16)
  body(ctx, '900 Harbor Ave', left, y + 222, 14)
  body(ctx, 'Newark, NJ 07114', left, y + 242, 14)

  label(ctx, 'SHIP TO', left + 250, y + 180)
  body(ctx, 'Harbor Cold Storage', left + 250, y + 202, 16)
  body(ctx, '410 Pier 9, Bay 4', left + 250, y + 222, 14)
  body(ctx, 'Oakland, CA 94607', left + 250, y + 242, 14)

  const stats = [
    ['CARTONS', '24'],
    ['WEIGHT', '186.4 lb'],
    ['CUBE', '42.8 ft³'],
  ]
  stats.forEach((stat, index) => {
    const sx = left + index * 148
    const sy = y + 262
    ctx.strokeStyle = 'rgba(28, 34, 44, 0.35)'
    ctx.lineWidth = 1
    roundRect(ctx, sx, sy, 136, 46, 6)
    ctx.stroke()
    label(ctx, stat[0], sx + 10, sy + 16)
    body(ctx, stat[1], sx + 10, sy + 36, 16)
  })

  drawBarcode(ctx, left, y + 332, 64, 500)

  const qrModuleSize = 5
  const qrX = x + cardW - 28 - (25 + 4) * qrModuleSize
  drawQr(ctx, qrX, y + 100, qrModuleSize, 25)

  const metaX = qrX
  label(ctx, 'PO NUMBER', metaX, y + 268)
  body(ctx, '450198877', metaX, y + 288, 15)
  label(ctx, 'DEPARTMENT', metaX, y + 314)
  body(ctx, '14  GROCERY', metaX, y + 334, 15)
  label(ctx, 'LOT / SEAL', metaX, y + 360)
  body(ctx, 'A19-FE  ·  229184', metaX, y + 380, 15)
  label(ctx, 'SERVICE', metaX, y + 406)
  body(ctx, 'PRIORITY COLD', metaX, y + 426, 15)

  ctx.save()
  ctx.translate(x + 500, y + 214)
  ctx.rotate(-0.28)
  ctx.strokeStyle = '#9d342c'
  ctx.lineWidth = 3
  ctx.strokeRect(-62, -20, 124, 40)
  ctx.fillStyle = '#9d342c'
  ctx.font = '700 16px "IBM Plex Sans", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('FRAGILE', 0, 1)
  ctx.restore()

  ctx.fillStyle = '#3d4654'
  ctx.font = '500 9px "IBM Plex Mono", ui-monospace, monospace'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('NORTHLINE FREIGHT  ·  DO NOT STACK  ·  TEMP 2–8C  ·  SCAN BEFORE LOAD', x + 28, y + cardH - 16)

  ctx.save()
  roundRect(ctx, x, y, cardW, cardH, 16)
  ctx.strokeStyle = 'rgba(40, 30, 18, 0.4)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.restore()

  const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.38, w / 2, h / 2, h * 0.78)
  vignette.addColorStop(0, 'rgba(0,0,0,0)')
  vignette.addColorStop(1, 'rgba(0,0,0,0.28)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, w, h)
}
