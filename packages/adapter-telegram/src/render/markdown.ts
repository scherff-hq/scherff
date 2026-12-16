import { fit, pack } from './chunks'
import { inline, renderPre } from './html'
import { renderTable, tableEnd } from './tables'

const FENCE = /```[^\n]*\n([\s\S]*?)(?:\n```|```|$)/g

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim() !== '')
    .flatMap((paragraph) => fit(paragraph.replace(/^\n+|\n+$/g, ''), inline))
}

function prose(text: string, tableWidth: number): string[] {
  const lines = text.split('\n')
  const units: string[] = []
  let pending: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const end = tableEnd(lines, i)
    if (end === undefined) {
      pending.push(lines[i] ?? '')
      continue
    }
    units.push(...paragraphs(pending.join('\n')), ...renderTable(lines.slice(i, end), tableWidth))
    pending = []
    i = end - 1
  }
  return [...units, ...paragraphs(pending.join('\n'))]
}

export function markdownUnits(text: string, tableWidth: number): string[] {
  const units: string[] = []
  const fence = new RegExp(FENCE)
  let last = 0
  for (let match = fence.exec(text); match !== null; match = fence.exec(text)) {
    if (match[0] === '') break
    units.push(...prose(text.slice(last, match.index), tableWidth), ...fit(match[1] ?? '', renderPre))
    last = match.index + match[0].length
  }
  return [...units, ...prose(text.slice(last), tableWidth)]
}

export function markdownToHtml(text: string, tableWidth: number): string[] {
  return pack(markdownUnits(text, tableWidth))
}
