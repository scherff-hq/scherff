import { LIMIT } from './chunks'
import { characters, inline, renderPre } from './html'

const ROW = /^\s*\|.*\|\s*$/
const SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/
const WIDE = /[\p{Extended_Pictographic}ᄀ-ᅟ⺀-꓏가-힣豈-﫿＀-｠￠-￦]/u

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'))
}

function plain(cell: string): string {
  return cell.replace(/`([^`\n]+)`/g, '$1').replace(/\*\*(?=\S)([^\n]+?)\*\*/g, '$1')
}

function at(row: string[], index: number): string {
  return row[index] ?? ''
}

function boxTable(rows: string[][], width: number): string | undefined {
  const text = rows.map((row) => row.map(plain))
  if (text.some((row) => row.some((cell) => WIDE.test(cell)))) return undefined
  const widths = (text[0] ?? []).map((_, j) => Math.max(...text.map((row) => characters(at(row, j)).length)))
  if (widths.reduce((sum, w) => sum + w + 3, 1) > width) return undefined
  const line = (left: string, middle: string, right: string): string => left + widths.map((w) => '─'.repeat(w + 2)).join(middle) + right
  const render = (row: string[]): string => `│ ${row.map((cell, j) => cell + ' '.repeat((widths[j] ?? 0) - characters(cell).length)).join(' │ ')} │`
  const [head = [], ...body] = text
  return renderPre([line('┌', '┬', '┐'), render(head), line('├', '┼', '┤'), ...body.map(render), line('└', '┴', '┘')].join('\n'))
}

function cardTable(rows: string[][]): string[] {
  const [head = [], ...body] = rows
  return body.map((row) => {
    const fields = row.slice(1).flatMap((cell, j) => (cell === '' ? [] : [`${inline(at(head, j + 1))}: ${inline(cell)}`]))
    const lines = fields.map((field, i) => `${i === fields.length - 1 ? '└' : '├'} ${field}`)
    return [`<b>${inline(at(row, 0))}</b>`, ...lines].join('\n')
  })
}

function packCards(cards: string[]): string[] {
  const units: string[] = []
  let current = ''
  for (const card of cards) {
    if (current !== '' && current.length + 2 + card.length > LIMIT) {
      units.push(current)
      current = ''
    }
    current = current === '' ? card : `${current}\n\n${card}`
  }
  if (current !== '') units.push(current)
  return units
}

export function renderTableRows(parsed: string[][], width: number): string[] {
  const columns = (parsed[0] ?? []).length
  const rows = parsed.map((row) => Array.from({ length: columns }, (_, j) => at(row, j)))
  const box = boxTable(rows, width)
  if (box !== undefined && box.length <= LIMIT) return [box]
  return packCards(cardTable(rows))
}

export function tableEnd(lines: string[], start: number): number | undefined {
  const head = lines[start] ?? ''
  if (!ROW.test(head) || !SEPARATOR.test(lines[start + 1] ?? '') || !head.includes('|')) return undefined
  let end = start + 2
  while (end < lines.length && ROW.test(lines[end] ?? '')) end++
  return end
}

export function renderTable(lines: string[], width: number): string[] {
  const [head = '', , ...body] = lines
  return renderTableRows([head, ...body].map(cells), width)
}
