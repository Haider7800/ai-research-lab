export class RollingStats {
  private values: number[] = []
  private readonly capacity: number

  constructor(capacity = 180) {
    this.capacity = capacity
  }

  push(value: number): void {
    this.values.push(value)
    if (this.values.length > this.capacity) {
      this.values.shift()
    }
  }

  get count(): number {
    return this.values.length
  }

  avg(): number | null {
    if (this.values.length === 0) return null
    let sum = 0
    for (const value of this.values) sum += value
    return sum / this.values.length
  }

  p95(): number | null {
    if (this.values.length === 0) return null
    const sorted = this.values.slice().sort((a, b) => a - b)
    const index = Math.min(sorted.length - 1, Math.floor(0.95 * (sorted.length - 1)))
    return sorted[index] ?? null
  }

  reset(): void {
    this.values = []
  }
}

export class RateMeter {
  private stamps: number[] = []

  mark(now: number): void {
    this.stamps.push(now)
    const cutoff = now - 1000
    while (this.stamps.length > 0 && (this.stamps[0] ?? 0) < cutoff) {
      this.stamps.shift()
    }
  }

  hz(): number | null {
    if (this.stamps.length < 2) return null
    const first = this.stamps[0]
    const last = this.stamps[this.stamps.length - 1]
    if (first === undefined || last === undefined || last <= first) return null
    return ((this.stamps.length - 1) * 1000) / (last - first)
  }

  reset(): void {
    this.stamps = []
  }
}

export function formatMs(value: number | null, digits = 2): string {
  if (value === null || Number.isNaN(value)) return '—'
  return value.toFixed(digits)
}

export function formatHz(value: number | null): string {
  if (value === null || Number.isNaN(value)) return '—'
  return value.toFixed(1)
}

export function formatDb(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return value.toFixed(1)
}
