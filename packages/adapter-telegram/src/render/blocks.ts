import { formatContext, t } from '@scherff/sdk'
import type { Block, DashboardState, Locale } from '@scherff/sdk'
import { subagentsCard } from './agents'
import { heldCard, notice, permissionCard, questionCard } from './cards'
import { fit, pack } from './chunks'
import { clipEscaped, renderPre, renderQuote } from './html'
import { markdownUnits } from './markdown'
import { screenHtml } from './screen'
import { renderTableRows } from './tables'

export interface RenderContext {
  locale: Locale
  tableWidth: number
  dashboard?: DashboardState
  now: number
}

type Of<T extends Block['type']> = Extract<Block, { type: T }>

const STATUS_LINES = 15
const STATUS_LABEL_MAX = 200
const MARKS = { running: '⏳', done: '✓', error: '❌' }

function statusCard(block: Of<'status'>): string {
  return block.calls
    .slice(-STATUS_LINES)
    .map((call) => {
      const label = call.summary === call.tool || call.summary.startsWith('$ ') ? call.summary : `${call.tool} ${call.summary}`
      return `${MARKS[call.state]} ${clipEscaped(label, STATUS_LABEL_MAX)}`
    })
    .join('\n')
}

const codeUnits = (block: Of<'code'>): string[] => (block.text === '' ? [] : fit(block.text, renderPre))

const quoteUnits = (block: Of<'quote'>): string[] => (block.text.trim() === '' ? [] : fit(block.text, renderQuote))

const statusUnits = (block: Of<'status'>): string[] => (block.calls.length === 0 ? [] : [statusCard(block)])

function contextLine(block: Of<'context'>, ctx: RenderContext): string {
  return block.limit <= 0 ? `🧠 ${String(block.used)}` : formatContext(block.used, block.limit, ctx.locale)
}

function renderBlock(block: Block, ctx: RenderContext): string[] {
  switch (block.type) {
    case 'markdown':
      return markdownUnits(block.text, ctx.tableWidth)
    case 'code':
      return codeUnits(block)
    case 'quote':
      return quoteUnits(block)
    case 'table':
      return renderTableRows([block.header, ...block.rows], ctx.tableWidth)
    case 'question':
      return [questionCard(block)]
    case 'permission':
      return [permissionCard(block, ctx)]
    case 'screen':
      return [screenHtml(block.text, t(ctx.locale, 'terminal_empty'))]
    case 'status':
      return statusUnits(block)
    case 'file':
      return []
    case 'notice':
      return [notice(ctx, block.code, block.params)]
    case 'context':
      return [contextLine(block, ctx)]
    case 'subagents':
      return [subagentsCard(block, ctx)]
    case 'held':
      return [heldCard(block, ctx)]
  }
}

export function renderBlocks(blocks: Block[], ctx: RenderContext): string[] {
  return pack(blocks.flatMap((block) => renderBlock(block, ctx)))
}
