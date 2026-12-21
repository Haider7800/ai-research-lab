import type { ReactNode } from 'react'

const TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],]/g

export function highlightJson(source: string, repairedPaths: Set<string>): ReactNode[] {
  const nodes: ReactNode[] = []
  let last = 0
  let match: RegExpExecArray | null
  let keyIndex = 0
  TOKEN.lastIndex = 0

  while ((match = TOKEN.exec(source)) !== null) {
    if (match.index > last) {
      nodes.push(source.slice(last, match.index))
    }
    const [raw, quoted, colon] = match
    if (quoted && colon) {
      const key = quoted.slice(1, -1)
      const repaired = repairedPaths.has(key)
      nodes.push(
        <span key={`k-${keyIndex}`} className={repaired ? 'tok-key repaired' : 'tok-key'}>
          {quoted}
        </span>,
      )
      nodes.push(
        <span key={`c-${keyIndex}`} className="tok-punc">
          {colon}
        </span>,
      )
      keyIndex += 1
    } else if (quoted) {
      nodes.push(
        <span key={`s-${match.index}`} className="tok-str">
          {raw}
        </span>,
      )
    } else if (raw === 'true' || raw === 'false') {
      nodes.push(
        <span key={`b-${match.index}`} className="tok-bool">
          {raw}
        </span>,
      )
    } else if (raw === 'null') {
      nodes.push(
        <span key={`n-${match.index}`} className="tok-null">
          {raw}
        </span>,
      )
    } else if (/^-?\d/.test(raw)) {
      nodes.push(
        <span key={`d-${match.index}`} className="tok-num">
          {raw}
        </span>,
      )
    } else {
      nodes.push(
        <span key={`p-${match.index}`} className="tok-punc">
          {raw}
        </span>,
      )
    }
    last = match.index + raw.length
  }
  if (last < source.length) nodes.push(source.slice(last))
  return nodes
}
