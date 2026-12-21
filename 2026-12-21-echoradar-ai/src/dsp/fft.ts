/** In-place iterative radix-2 Cooley–Tukey FFT. N must be a power of two. */
export class Radix2FFT {
  readonly n: number
  private readonly rev: Uint32Array
  private readonly cosTable: Float64Array
  private readonly sinTable: Float64Array
  readonly re: Float64Array
  readonly im: Float64Array

  constructor(n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) {
      throw new Error(`FFT size must be a power of two, got ${n}`)
    }
    this.n = n
    this.re = new Float64Array(n)
    this.im = new Float64Array(n)
    this.rev = new Uint32Array(n)
    this.cosTable = new Float64Array(n / 2)
    this.sinTable = new Float64Array(n / 2)

    const bits = Math.log2(n)
    for (let i = 0; i < n; i++) {
      let x = i
      let r = 0
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1)
        x >>= 1
      }
      this.rev[i] = r
    }

    for (let i = 0; i < n / 2; i++) {
      const angle = (-2 * Math.PI * i) / n
      this.cosTable[i] = Math.cos(angle)
      this.sinTable[i] = Math.sin(angle)
    }
  }

  /** Load a real-valued frame (imaginary part cleared) and transform in place. */
  forwardReal(input: Float32Array | Float64Array): void {
    const { n, re, im, rev } = this
    for (let i = 0; i < n; i++) {
      const j = rev[i]
      re[i] = input[j] ?? 0
      im[i] = 0
    }
    this.transform()
  }

  private transform(): void {
    const { n, re, im, cosTable, sinTable } = this
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1
      const step = n / size
      for (let i = 0; i < n; i += size) {
        for (let j = 0; j < half; j++) {
          const tw = j * step
          const wr = cosTable[tw]
          const wi = sinTable[tw]
          const even = i + j
          const odd = even + half
          const tr = wr * re[odd] - wi * im[odd]
          const ti = wr * im[odd] + wi * re[odd]
          re[odd] = re[even] - tr
          im[odd] = im[even] - ti
          re[even] += tr
          im[even] += ti
        }
      }
    }
  }

  /** Power spectrum for bins 0 .. n/2 inclusive. */
  powerSpectrum(out: Float64Array): void {
    const half = this.n >> 1
    for (let k = 0; k <= half; k++) {
      const r = this.re[k]
      const i = this.im[k]
      out[k] = r * r + i * i
    }
  }
}

export function hannWindow(n: number): Float64Array {
  const w = new Float64Array(n)
  const denom = n - 1
  for (let i = 0; i < n; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom))
  }
  return w
}

/** Parabolic interpolation around a spectral peak. Returns fractional bin offset in [-0.5, 0.5]. */
export function parabolicOffset(y0: number, y1: number, y2: number): number {
  const denom = y0 - 2 * y1 + y2
  if (Math.abs(denom) < 1e-18) return 0
  const delta = (0.5 * (y0 - y2)) / denom
  if (delta > 0.5) return 0.5
  if (delta < -0.5) return -0.5
  return delta
}
