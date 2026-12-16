const ELLIPSIS = '…'

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }

export function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (char) => ENTITIES[char] ?? char)
}

export function escapeAttr(text: string): string {
  return escapeHtml(text).replaceAll('"', '&quot;')
}

export function renderPre(raw: string): string {
  return `<pre>${escapeHtml(raw)}</pre>`
}

export function renderQuote(raw: string): string {
  return `<blockquote>${escapeHtml(raw)}</blockquote>`
}

export function clipEscaped(raw: string, max: number): string {
  const whole = escapeHtml(raw)
  if (whole.length <= max) return whole
  let out = ''
  for (const char of characters(raw)) {
    const piece = escapeHtml(char)
    if (out.length + piece.length + ELLIPSIS.length > max) break
    out += piece
  }
  return out + ELLIPSIS
}

export function characters(text: string): string[] {
  return Array.from(text)
}

export function inline(raw: string): string {
  return raw
    .split(/(`[^`\n]+`)/)
    .map((part, i) => (i % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : escapeHtml(part).replace(/\*\*(?=\S)([^\n]+?)\*\*/g, '<b>$1</b>')))
    .join('')
}
