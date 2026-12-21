import type { Scratch } from './metrics'

const BLOCK_W = 40
const BLOCK_H = 30

export function markSoftBlocks(scratch: Scratch, edgeCeiling: number): void {
  const w = scratch.width
  const h = scratch.height
  const flags = scratch.blockFlags
  const edge = scratch.edgeMag
  flags.fill(0)

  for (let by = 0; by < h; by += BLOCK_H) {
    for (let bx = 0; bx < w; bx += BLOCK_W) {
      const y1 = Math.min(h, by + BLOCK_H)
      const x1 = Math.min(w, bx + BLOCK_W)
      let sum = 0
      let count = 0
      for (let y = by; y < y1; y++) {
        const row = y * w
        for (let x = bx; x < x1; x++) {
          sum += edge[row + x]
          count++
        }
      }
      if (count === 0 || sum / count >= edgeCeiling) continue
      for (let y = by; y < y1; y++) {
        const row = y * w
        for (let x = bx; x < x1; x++) flags[row + x] = 1
      }
    }
  }
}

export function paintMask(
  image: ImageData,
  scratch: Scratch,
  opts: { edges: boolean; blurField: boolean; edgeMin: number },
): void {
  const n = scratch.width * scratch.height
  const data = image.data
  const glare = scratch.glareMask
  const edge = scratch.edgeMag
  const soft = scratch.blockFlags

  for (let i = 0; i < n; i++) {
    const o = i * 4
    if (glare[i]) {
      data[o] = 255
      data[o + 1] = 72
      data[o + 2] = 48
      data[o + 3] = 178
      continue
    }
    if (opts.edges && edge[i] >= opts.edgeMin) {
      const alpha = Math.min(210, 50 + (edge[i] - opts.edgeMin) * 0.35)
      data[o] = 45
      data[o + 1] = 230
      data[o + 2] = 214
      data[o + 3] = alpha
      continue
    }
    if (opts.blurField && soft[i]) {
      data[o] = 255
      data[o + 1] = 176
      data[o + 2] = 64
      data[o + 3] = 48
      continue
    }
    data[o] = 0
    data[o + 1] = 0
    data[o + 2] = 0
    data[o + 3] = 0
  }
}
