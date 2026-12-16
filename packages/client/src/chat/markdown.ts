import { Marked } from 'marked'
import type { Token } from 'marked'
import { NAMED_ENTITIES } from './entities'

export type { Tokens as MarkdownTokens } from 'marked'
export type MarkdownToken = Token

const SAFE_HREF = /^(https?:|mailto:)/i
const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeText(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

const parser = new Marked({
  gfm: true,
  breaks: true,
  async: false,
  renderer: {
    html: (token) => escapeText(token.text),
    image: (token) => escapeText(token.text !== '' ? token.text : (token.title ?? '')),
  },
})

export function isSafeHref(value: string | null): boolean {
  return value !== null && SAFE_HREF.test(value.trim())
}

export function parseMarkdown(text: string): string {
  return parser.parse(text, { async: false })
}

export function lexMarkdown(text: string): MarkdownToken[] {
  return parser.lexer(text)
}

const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]*));/g
const CODE_POINT_MAX = 0x10ffff

export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED_ENTITIES.get(name) ?? whole
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex ?? '', 16)
    return code > 0 && code <= CODE_POINT_MAX ? String.fromCodePoint(code) : whole
  })
}
