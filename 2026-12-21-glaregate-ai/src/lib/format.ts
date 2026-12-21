export function formatSharpness(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value < 100) return value.toFixed(1)
  const rounded = String(Math.round(value))
  return rounded.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return `${value.toFixed(1)}%`
}

export function formatMs(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return value.toFixed(2)
}

export function formatCount(value: number): string {
  return Math.max(0, Math.round(value)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function formatClock(date = new Date()): string {
  const pad = (n: number, len = 2) => n.toString().padStart(len, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}
