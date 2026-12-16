import type { Block, DashboardState, Locale, Message } from '@scherff/sdk'
import type { Keyboard } from '../bot/api'
import { modeButton } from '../render/mode'
import { renderMessage } from '../render/message'
import { terminalKeyRows } from '../render/terminal-keys'
import type { RenderedFile } from '../render/message'
import { formatToolResult } from './files'
import type { FinishedCall } from './tool-memory'

interface OutputFile {
  name: string
  content: string
  caption: string
}

export interface Plan {
  parts: string[]
  keyboard: Keyboard
  silent: boolean
  files: RenderedFile[]
  output?: OutputFile
}

export interface PlanEnv {
  locale: Locale
  tableWidth: number
  dashboard: DashboardState
  now: number
  finished?: FinishedCall
}

const TERMINAL_PREFIX = '🧑‍💻 '
const OTHER_PREFIX = '💻 '

export function isEcho(message: Message): boolean {
  return message.author.kind === 'user' && message.origin === 'telegram'
}

function prefixed(message: Message): Message {
  if (message.author.kind !== 'user') return message
  const prefix = message.origin === 'terminal' ? TERMINAL_PREFIX : OTHER_PREFIX
  const [first, ...rest] = message.blocks
  const blocks: Block[] =
    first?.type === 'markdown' ? [{ ...first, text: prefix + first.text }, ...rest] : [{ type: 'markdown', text: prefix.trimEnd() }, ...message.blocks]
  return { ...message, blocks }
}

function loneCode(message: Message): string | undefined {
  const [only] = message.blocks
  return message.author.kind === 'session' && message.blocks.length === 1 && only?.type === 'code' ? only.text : undefined
}

export function hasScreen(message: Message): boolean {
  return message.blocks.some((block) => block.type === 'screen')
}

function isDone(message: Message): boolean {
  return message.blocks.some((block) => block.type === 'notice' && block.code === 'done')
}

export function buildPlan(message: Message, env: PlanEnv): Plan {
  const rendered = renderMessage(prefixed(message), { locale: env.locale, tableWidth: env.tableWidth, dashboard: env.dashboard, now: env.now })
  const extra = isDone(message) ? [[modeButton(env.locale, env.dashboard.mode)]] : hasScreen(message) ? terminalKeyRows(message.conversationId) : []
  const keyboard = [...rendered.keyboard, ...extra]
  const plan: Plan = { ...rendered, keyboard }
  const output = loneCode(message)
  if (output === undefined) return plan
  const result = formatToolResult({
    output,
    summary: env.finished?.summary ?? env.finished?.tool ?? 'output',
    isError: env.finished?.isError ?? false,
    locale: env.locale,
    ...(env.finished === undefined ? {} : { tool: env.finished.tool }),
  })
  if ('html' in result) return { ...plan, parts: [result.html] }
  return { ...plan, parts: [], output: { ...result.file, caption: result.caption } }
}
