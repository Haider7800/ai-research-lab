export function fnv1a(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function patchSignature(patch: string, errorSignature: string): string {
  return fnv1a(`${normalize(patch)}\n::\n${errorSignature}`)
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n').trim()
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}
