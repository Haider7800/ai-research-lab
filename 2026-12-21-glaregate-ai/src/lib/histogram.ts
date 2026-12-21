export function drawHistogram(canvas: HTMLCanvasElement, bins: Uint32Array | null): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const cssW = canvas.clientWidth || 320
  const cssH = canvas.clientHeight || 56
  const w = Math.max(1, Math.round(cssW * dpr))
  const h = Math.max(1, Math.round(cssH * dpr))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }

  ctx.clearRect(0, 0, w, h)
  ctx.fillStyle = '#070b14'
  ctx.fillRect(0, 0, w, h)
  if (!bins) return

  let peak = 1
  for (let i = 0; i < bins.length; i++) {
    if (bins[i] > peak) peak = bins[i]
  }

  const gap = Math.max(1, Math.round(dpr))
  const bw = (w - gap * (bins.length - 1)) / bins.length
  const base = h - Math.round(2 * dpr)
  const maxBar = Math.max(1, base - Math.round(3 * dpr))

  for (let i = 0; i < bins.length; i++) {
    const bh = (bins[i] / peak) * maxBar
    const x = i * (bw + gap)
    const y = base - bh
    if (i <= 1) ctx.fillStyle = '#7dd3fc'
    else if (i >= bins.length - 2) ctx.fillStyle = '#ff8f7a'
    else {
      const t = i / (bins.length - 1)
      ctx.fillStyle = `rgba(52, 211, 153, ${0.38 + t * 0.55})`
    }
    ctx.fillRect(x, y, Math.max(1, bw), bh)
  }

  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)'
  ctx.fillRect(0, base, w, Math.max(1, dpr))
}
