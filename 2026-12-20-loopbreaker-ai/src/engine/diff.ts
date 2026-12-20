import type { DiffLine } from '../types'

export function diffLines(original: string, patched: string): DiffLine[] {
  const left = splitKeep(original)
  const right = splitKeep(patched)
  const table = lcsTable(left, right)
  const raw: DiffLine[] = []
  let i = left.length
  let j = right.length

  while (i > 0 && j > 0) {
    if (left[i - 1] === right[j - 1]) {
      raw.push({ kind: 'equal', text: left[i - 1] })
      i -= 1
      j -= 1
    } else if (table[i - 1][j] >= table[i][j - 1]) {
      raw.push({ kind: 'remove', text: left[i - 1] })
      i -= 1
    } else {
      raw.push({ kind: 'add', text: right[j - 1] })
      j -= 1
    }
  }
  while (i > 0) {
    raw.push({ kind: 'remove', text: left[i - 1] })
    i -= 1
  }
  while (j > 0) {
    raw.push({ kind: 'add', text: right[j - 1] })
    j -= 1
  }

  raw.reverse()

  let leftNo = 1
  let rightNo = 1
  return raw.map((line) => {
    if (line.kind === 'equal') {
      const numbered = { ...line, leftNo, rightNo }
      leftNo += 1
      rightNo += 1
      return numbered
    }
    if (line.kind === 'remove') {
      const numbered = { ...line, leftNo }
      leftNo += 1
      return numbered
    }
    const numbered = { ...line, rightNo }
    rightNo += 1
    return numbered
  })
}

function splitKeep(text: string): string[] {
  if (text.length === 0) return []
  return text.replace(/\r\n/g, '\n').split('\n')
}

function lcsTable(left: string[], right: string[]): number[][] {
  const rows = left.length + 1
  const cols = right.length + 1
  const table: number[][] = Array.from({ length: rows }, () => Array(cols).fill(0))
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      table[i][j] =
        left[i - 1] === right[j - 1]
          ? table[i - 1][j - 1] + 1
          : Math.max(table[i - 1][j], table[i][j - 1])
    }
  }
  return table
}
