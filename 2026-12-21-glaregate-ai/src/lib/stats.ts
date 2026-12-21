export class LatencyWindow {
  private readonly samples: number[]
  private head = 0
  private count = 0
  last = 0

  constructor(private readonly capacity = 120) {
    this.samples = new Array<number>(capacity).fill(0)
  }

  push(value: number): void {
    this.samples[this.head] = value
    this.head = (this.head + 1) % this.capacity
    if (this.count < this.capacity) this.count++
    this.last = value
  }

  reset(): void {
    this.head = 0
    this.count = 0
    this.last = 0
  }

  snapshot(): { last: number; avg: number; p95: number } {
    const n = this.count
    if (n === 0) return { last: 0, avg: 0, p95: 0 }
    let sum = 0
    const ordered = new Array<number>(n)
    const start = n === this.capacity ? this.head : 0
    for (let i = 0; i < n; i++) {
      const value = this.samples[(start + i) % this.capacity]
      ordered[i] = value
      sum += value
    }
    ordered.sort((a, b) => a - b)
    const idx = Math.min(n - 1, Math.max(0, Math.ceil(0.95 * n) - 1))
    return { last: this.last, avg: sum / n, p95: ordered[idx] ?? this.last }
  }
}
