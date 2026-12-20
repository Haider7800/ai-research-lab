import type { Language } from '../types'

export function languageFromFilename(filename: string): Language | null {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.py')) return 'python'
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript'
  if (lower.endsWith('.js') || lower.endsWith('.jsx') || lower.endsWith('.mjs')) {
    return 'javascript'
  }
  return null
}

export function detectLanguage(code: string, filename?: string): Language {
  if (filename) {
    const fromName = languageFromFilename(filename)
    if (fromName) return fromName
  }

  const pythonHits =
    Number(/\bdef\s+\w+\s*\(/.test(code)) +
    Number(/\bimport\s+\w+/.test(code) && !/\bfrom\s+['"]/.test(code)) +
    Number(/^\s*elif\s+/m.test(code)) +
    Number(/:\s*$/m.test(code) && /\bprint\s*\(/.test(code))

  const tsHits =
    Number(/:\s*(string|number|boolean|void|unknown|never)\b/.test(code)) +
    Number(/\b(interface|type)\s+[A-Z]\w*/.test(code)) +
    Number(/\bas\s+[A-Z]\w*/.test(code)) +
    Number(/<[A-Z]\w*>/.test(code))

  if (pythonHits >= 2 && pythonHits > tsHits) return 'python'
  if (tsHits >= 1) return 'typescript'
  if (/\b(function|const|let|=>|console\.log)\b/.test(code)) return 'javascript'
  if (pythonHits >= 1) return 'python'
  return 'javascript'
}

export function isJsFamily(language: Language): boolean {
  return language === 'javascript' || language === 'typescript'
}
