import { characters, escapeHtml } from './html'

const SCREEN_LIMIT = 3500
const RULE = /^[\s─━═]*$/
const NOISE = ['tmux focus-events', 'tmux detected']
const GAP = /\S {6,}\S|^ {6,}\S/

function blankAt(row: string[], column: number): boolean {
  return row[column] === undefined || row[column] === ' '
}

function squeezeColumns(lines: string[]): string[] {
  const rows = lines.map((line) => characters(line.trimEnd()))
  const width = Math.max(0, ...rows.map((row) => row.length))
  const keep: boolean[] = []
  for (let c = 0; c < width; c++) {
    const blank = rows.every((row) => blankAt(row, c))
    const continues = keep[c - 1] === true && !rows.every((row) => blankAt(row, c - 1))
    keep.push(!blank || c === 0 || continues)
  }
  return rows.map((row) =>
    row
      .filter((_, c) => keep[c])
      .join('')
      .trimEnd(),
  )
}

function squeezeBlocks(lines: string[]): string[] {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (!GAP.test(line)) {
      out.push(line.trimEnd())
      i++
      continue
    }
    let end = i
    while (end < lines.length && GAP.test(lines[end] ?? '')) end++
    out.push(...squeezeColumns(lines.slice(i, end)))
    i = end
  }
  return out
}

export function screenHtml(screen: string, empty: string): string {
  const lines = squeezeBlocks(screen.split('\n').filter((line) => !RULE.test(line) && !NOISE.some((noise) => line.includes(noise))))
  const kept: string[] = []
  let size = 0
  for (const line of lines.toReversed()) {
    size += line.length + 1
    if (size > SCREEN_LIMIT) break
    kept.unshift(line)
  }
  return kept.length > 0 ? `<pre>${escapeHtml(kept.join('\n'))}</pre>` : escapeHtml(empty)
}
