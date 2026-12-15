import { t } from '@scherff/sdk'
import type { Block } from '@scherff/sdk'
import { ui } from '../i18n/ui'
import type { RenderContext } from './blocks'
import { clipEscaped, escapeHtml } from './html'

type Of<T extends Block['type']> = Extract<Block, { type: T }>

const HEADER_MAX = 100
const QUESTION_MAX = 1000
const LABEL_MAX = 60
const DESCRIPTION_MAX = 200
const QUESTION_PREVIEW_MAX = 1500
const ANSWER_MAX = 300
const TOOL_MAX = 100
const PERMISSION_DESCRIPTION_MAX = 800
const PERMISSION_PREVIEW_MAX = 3000
const HELD_ENTRY_MAX = 500
const CHOSEN_MAX = 120

export function notice(ctx: RenderContext, code: Parameters<typeof t>[1], params?: Parameters<typeof t>[2]): string {
  return escapeHtml(t(ctx.locale, code, params))
}

export function questionCard(block: Of<'question'>): string {
  const lines: string[] = []
  if (block.header !== undefined && block.header !== '') lines.push(`<b>${clipEscaped(block.header, HEADER_MAX)}</b>`)
  lines.push(`❓ ${clipEscaped(block.question, QUESTION_MAX)}`)
  for (const option of block.options) {
    if (option.description !== undefined && option.description !== '') {
      lines.push(`• <b>${clipEscaped(option.label, LABEL_MAX)}</b>: ${clipEscaped(option.description, DESCRIPTION_MAX)}`)
    }
  }
  if (block.preview !== '') lines.push(`<pre>${clipEscaped(block.preview, QUESTION_PREVIEW_MAX)}</pre>`)
  const card = lines.join('\n')
  return block.answer === undefined ? card : `${card}\n\n→ <b>${clipEscaped(block.answer, ANSWER_MAX)}</b>`
}

function permissionTail(block: Of<'permission'>, ctx: RenderContext): string {
  const state = block.state === 'allowed' || block.state === 'denied' ? [notice(ctx, block.state)] : []
  const chosen = block.chosen === undefined ? [] : [`→ <b>${clipEscaped(block.chosen, CHOSEN_MAX)}</b>`]
  const note = block.note === undefined ? [] : [notice(ctx, block.note)]
  const lines = [...state, ...chosen, ...note]
  return lines.length === 0 ? '' : `\n\n${lines.join('\n')}`
}

export function permissionCard(block: Of<'permission'>, ctx: RenderContext): string {
  const lines = [ui(ctx.locale, 'permission.title', { tool: clipEscaped(block.tool, TOOL_MAX) })]
  if (block.description !== '') lines.push(clipEscaped(block.description, PERMISSION_DESCRIPTION_MAX))
  if (block.preview !== '') lines.push(`<pre>${clipEscaped(block.preview, PERMISSION_PREVIEW_MAX)}</pre>`)
  return lines.join('\n') + permissionTail(block, ctx)
}

export function heldCard(block: Of<'held'>, ctx: RenderContext): string {
  const params = { count: block.entries.length, provider: block.provider }
  const head = notice(ctx, block.stalled ? 'held_stalled' : 'held_header', params)
  const entries = block.entries.map((entry, i) => `${String(i + 1)}. ${clipEscaped(entry.text, HELD_ENTRY_MAX)}`)
  const similar = block.similar.map(([a, b]) => notice(ctx, 'held_similar', { a: a + 1, b: b + 1 }))
  return [head, ...entries, ...similar].join('\n')
}
