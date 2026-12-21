export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  const prev = new Array<number>(b.length + 1)
  const curr = new Array<number>(b.length + 1)
  for (let j = 0; j <= b.length; j += 1) prev[j] = j

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j]
  }
  return prev[b.length]
}

export function normalizeToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function tokenize(value: string): string[] {
  return normalizeToken(value)
    .split('_')
    .filter((part) => part.length > 0)
}

export function canonicalKey(value: string): string {
  return value.replace(/[-_\s]/g, '').toLowerCase()
}

export interface EnumMatch {
  value: string
  score: number
  reason: string
}

export function closestEnum(raw: string, allowed: string[]): EnumMatch | null {
  const needle = raw.trim()
  if (!needle) return null

  const exact = allowed.find((item) => item === needle)
  if (exact) return { value: exact, score: 1, reason: 'exact' }

  const lower = allowed.find((item) => item.toLowerCase() === needle.toLowerCase())
  if (lower) return { value: lower, score: 0.99, reason: 'case-insensitive' }

  const needleNorm = normalizeToken(needle)
  const needleTokens = tokenize(needle)

  let best: EnumMatch | null = null
  let second = 0

  for (const candidate of allowed) {
    const candNorm = normalizeToken(candidate)
    const candTokens = tokenize(candidate)
    let score = 0
    let reason = 'similarity'

    if (needleNorm === candNorm) {
      score = 0.98
      reason = 'normalized equality'
    } else if (candNorm.startsWith(needleNorm) || needleNorm.startsWith(candNorm)) {
      const shorter = Math.min(needleNorm.length, candNorm.length)
      const longer = Math.max(needleNorm.length, candNorm.length)
      score = 0.72 + 0.25 * (shorter / longer)
      reason = 'prefix alignment'
    } else if (needleNorm.includes(candNorm) || candNorm.includes(needleNorm)) {
      const shorter = Math.min(needleNorm.length, candNorm.length)
      const longer = Math.max(needleNorm.length, candNorm.length)
      score = 0.68 + 0.22 * (shorter / longer)
      reason = 'substring alignment'
    }

    const overlap = needleTokens.filter((token) => candTokens.includes(token)).length
    if (overlap > 0) {
      const tokenScore = overlap / Math.max(needleTokens.length, candTokens.length)
      if (tokenScore + 0.35 > score) {
        score = Math.max(score, 0.55 + 0.4 * tokenScore)
        reason = 'token overlap'
      }
    }

    const dist = levenshtein(needleNorm, candNorm)
    const levScore = 1 - dist / Math.max(needleNorm.length, candNorm.length, 1)
    if (levScore > score) {
      score = levScore
      reason = 'levenshtein'
    }

    if (!best || score > best.score) {
      second = best?.score ?? 0
      best = { value: candidate, score, reason }
    } else if (score > second) {
      second = score
    }
  }

  if (!best) return null
  if (best.score < 0.55) return null
  if (best.score - second < 0.04 && best.score < 0.9) return null
  return best
}

export function closestKey(raw: string, allowed: string[]): string | null {
  const canon = canonicalKey(raw)
  const exact = allowed.find((key) => canonicalKey(key) === canon)
  if (exact) return exact

  let bestKey: string | null = null
  let bestScore = 0
  for (const key of allowed) {
    const dist = levenshtein(canon, canonicalKey(key))
    const score = 1 - dist / Math.max(canon.length, canonicalKey(key).length, 1)
    if (score > bestScore) {
      bestScore = score
      bestKey = key
    }
  }
  if (bestKey && bestScore >= 0.78 && canon.length >= 4) return bestKey
  return null
}
