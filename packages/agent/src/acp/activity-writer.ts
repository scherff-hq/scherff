import type { PermissionOption } from '@scherff/protocol'
import type { ActivityLog } from './activity-log'
import { clean, Sanitizer } from './sanitize'
import type { ToolContent } from './updates'

export const OUTPUT_MAX_LINES = 40
const LINE_MAX_CHARS = 2000
const KNOWN_TOOLS_MAX = 200

const RESET = '\x1b[0m'
const NEWLINE = '\r\n'

const style = (codes: string, text: string): string => (text === '' ? '' : `\x1b[${codes}m${text}${RESET}`)

const BOLD_CYAN = '1;36'
const DIM = '2'
const YELLOW = '33'
const GREEN = '32'
const RED = '31'
const MAGENTA = '35'

type Block = 'none' | 'message' | 'thought'

export interface ToolShown {
  id: string
  title?: string | undefined
  kind?: string | undefined
  status?: string | undefined
  paths?: string[] | undefined
  command?: string | undefined
  content?: ToolContent[] | null | undefined
}

export interface PermissionShown {
  title: string
  preview: string
  options: PermissionOption[]
}

interface ToolState {
  status: string
  printed: string
}

function capLine(line: string): string {
  return line.length > LINE_MAX_CHARS ? `${line.slice(0, LINE_MAX_CHARS)}…` : line
}

function linesOf(text: string): string[] {
  return clean(text).split('\n').map(capLine)
}

function contentLines(items: ToolContent[] | null | undefined): { text: string; tone: string | undefined }[] {
  const out: { text: string; tone: string | undefined }[] = []
  for (const item of items ?? []) {
    if (item.type === 'content' && item.content?.type === 'text' && item.content.text !== undefined) {
      for (const line of linesOf(item.content.text)) out.push({ text: line, tone: undefined })
    } else if (item.type === 'diff' && item.path !== undefined) {
      out.push({ text: clean(item.path), tone: '1' })
      if (item.newText !== undefined) for (const line of linesOf(item.newText)) out.push({ text: line, tone: GREEN })
    }
  }
  return out
}

export class ActivityWriter {
  private block: Block = 'none'
  private atLineStart = true
  private readonly message = new Sanitizer()
  private readonly thought = new Sanitizer()
  private readonly tools = new Map<string, ToolState>()

  constructor(private readonly log: ActivityLog) {}

  prompt(text: string): void {
    this.finishBlock()
    this.line(style(BOLD_CYAN, '▶ you'))
    for (const line of linesOf(text)) this.line(`  ${line}`)
    this.blank()
  }

  messageChunk(chunk: string): void {
    this.stream('message', this.message.push(chunk), (text) => text)
  }

  thoughtChunk(chunk: string): void {
    this.stream('thought', this.thought.push(chunk), (text) => style(DIM, text))
  }

  toolCall(tool: ToolShown): void {
    this.finishBlock()
    const title = clean(tool.title ?? tool.kind ?? 'tool')
    const kind = tool.kind === undefined || tool.kind === tool.title ? '' : style(DIM, ` ${clean(tool.kind)}`)
    this.line(`${style(YELLOW, '⏺')} ${style('1', title)}${kind}`)
    if (tool.command !== undefined) this.line(`  ${style(DIM, '$')} ${capLine(clean(tool.command))}`)
    for (const path of tool.paths ?? []) this.line(`  ${style(DIM, capLine(clean(path)))}`)
    this.remember(tool.id, { status: tool.status ?? 'pending', printed: '' })
    this.output(tool.id, tool.content)
    if (tool.status === 'completed' || tool.status === 'failed') this.settle(tool.id, tool.status)
  }

  toolUpdate(tool: ToolShown): void {
    this.finishBlock()
    if (!this.tools.has(tool.id)) this.line(`${style(YELLOW, '⏺')} ${style('1', clean(tool.title ?? tool.id))}`)
    const state = this.tools.get(tool.id) ?? { status: 'pending', printed: '' }
    this.remember(tool.id, state)
    if (tool.status === 'in_progress' && state.status !== 'in_progress') this.line(`  ${style(DIM, '… in progress')}`)
    if (tool.status !== undefined) state.status = tool.status
    this.output(tool.id, tool.content)
    if (tool.status === 'completed' || tool.status === 'failed') this.settle(tool.id, tool.status)
  }

  permissionAsked(asked: PermissionShown): void {
    this.finishBlock()
    this.line(`${style(MAGENTA, '? permission')} ${style('1', clean(asked.title))}`)
    for (const line of this.limited(asked.preview === '' ? [] : linesOf(asked.preview))) this.line(`  ${line}`)
    this.line(`  ${style(DIM, asked.options.map((o) => clean(o.name)).join(' | '))}`)
  }

  permissionOutcome(text: string): void {
    this.finishBlock()
    this.line(`  ${style(MAGENTA, '→')} ${clean(text)}`)
  }

  error(text: string): void {
    this.finishBlock()
    this.line(`${style(RED, '✗ error')} ${capLine(clean(text))}`)
  }

  turnEnd(stopReason: string | undefined): void {
    this.finishBlock()
    this.line(style(DIM, `── turn ended${stopReason === undefined ? '' : ` (${clean(stopReason)})`} ──`))
    this.blank()
  }

  sessionEnd(reason: string): void {
    this.finishBlock()
    this.line(style(DIM, `── session ended (${clean(reason)}) ──`))
    this.log.end()
  }

  private stream(block: Block, text: string, paint: (text: string) => string): void {
    if (text === '') return
    if (this.block !== block) {
      this.finishBlock()
      if (block === 'thought') this.line(style(DIM, '✻ thinking'))
      this.block = block
    }
    const parts = text.split('\n')
    let out = ''
    parts.forEach((part, index) => {
      if (index > 0) out += NEWLINE
      out += paint(part)
    })
    this.atLineStart = text.endsWith('\n')
    this.log.append(out)
  }

  private finishBlock(): void {
    if (this.block === 'none') return
    this.message.reset()
    this.thought.reset()
    if (!this.atLineStart) this.log.append(NEWLINE)
    this.atLineStart = true
    this.block = 'none'
  }

  private line(text: string): void {
    this.log.append(`${text}${NEWLINE}`)
    this.atLineStart = true
  }

  private blank(): void {
    this.log.append(NEWLINE)
  }

  private remember(id: string, state: ToolState): void {
    if (!this.tools.has(id) && this.tools.size >= KNOWN_TOOLS_MAX) {
      const oldest = this.tools.keys().next().value
      if (oldest !== undefined) this.tools.delete(oldest)
    }
    this.tools.set(id, state)
  }

  private limited(lines: string[]): string[] {
    if (lines.length <= OUTPUT_MAX_LINES) return lines
    const hidden = lines.length - OUTPUT_MAX_LINES
    return [...lines.slice(0, OUTPUT_MAX_LINES), style(DIM, `… ${String(hidden)} more lines`)]
  }

  private output(id: string, items: ToolContent[] | null | undefined): void {
    const lines = contentLines(items)
    const signature = lines.map((l) => l.text).join('\n')
    const state = this.tools.get(id)
    if (lines.length === 0 || state === undefined || state.printed === signature) return
    state.printed = signature
    const shown = this.limited(lines.map((l) => (l.tone === undefined ? l.text : style(l.tone, l.text))))
    for (const line of shown) this.line(`  ${style(DIM, '│')} ${line}`)
  }

  private settle(id: string, status: 'completed' | 'failed'): void {
    this.tools.delete(id)
    this.line(status === 'completed' ? `  ${style(GREEN, '✓ completed')}` : `  ${style(RED, '✗ failed')}`)
    this.blank()
  }
}
