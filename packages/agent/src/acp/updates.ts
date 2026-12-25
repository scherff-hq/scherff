import type { MirrorEvent } from '@scherff/protocol'
import { z } from 'zod'
import type { Clock } from '../util/clock'
import type { ActivityWriter, ToolShown } from './activity-writer'
import type { KnownCall } from './permissions'

const MODE_UPDATE_TEXT = /^\s*\[MODE_UPDATE\]\s*(\S*)\s*$/
const RETRY_NOTICE = /^\s*\[Retry \d+\/\d+\]/

const updateSchema = z.looseObject({ sessionUpdate: z.string() })

const chunkSchema = z.looseObject({ content: z.looseObject({ type: z.string(), text: z.string().optional() }) })

const toolContentSchema = z.looseObject({
  type: z.string(),
  path: z.string().optional(),
  newText: z.string().optional(),
  content: z.looseObject({ type: z.string(), text: z.string().optional() }).optional(),
})

const toolSchema = z.looseObject({
  toolCallId: z.string(),
  title: z.string().optional(),
  kind: z.string().optional(),
  status: z.string().optional(),
  rawInput: z.unknown().optional(),
  content: z.array(toolContentSchema).nullish(),
  locations: z.array(z.looseObject({ path: z.string() })).nullish(),
})

const usageSchema = z.looseObject({ used: z.number(), size: z.number() })

const modeSchema = z.looseObject({ currentModeId: z.string() })

export type ToolContent = z.infer<typeof toolContentSchema>

export interface UpdateSink {
  mirror(events: MirrorEvent[]): void
  usage(used: number, size: number): void
  mode(modeId: string): void
  log(line: string): void
}

export function contentText(items: ToolContent[] | null | undefined): string {
  const parts: string[] = []
  for (const item of items ?? []) {
    if (item.type === 'content' && item.content?.type === 'text' && item.content.text !== undefined) parts.push(item.content.text)
    else if (item.type === 'diff' && item.path !== undefined) parts.push(item.newText === undefined ? item.path : `${item.path}\n${item.newText}`)
  }
  return parts.join('\n')
}

function summaryOf(tool: z.infer<typeof toolSchema>): string {
  const paths = (tool.locations ?? []).map((l) => l.path)
  if (paths.length > 0) return paths.join(', ')
  return contentText(tool.content).split('\n')[0] ?? tool.kind ?? ''
}

function commandOf(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw
  if (typeof raw !== 'object' || raw === null) return undefined
  const command: unknown = (raw as Record<string, unknown>).command
  if (typeof command === 'string') return command
  return Array.isArray(command) ? command.filter((part): part is string => typeof part === 'string').join(' ') : undefined
}

function shownOf(tool: z.infer<typeof toolSchema>): ToolShown {
  return {
    id: tool.toolCallId,
    title: tool.title,
    kind: tool.kind,
    status: tool.status,
    paths: (tool.locations ?? []).map((l) => l.path),
    command: commandOf(tool.rawInput),
    content: tool.content,
  }
}

const OUTPUT_MAX = 65_536

const terminalSchema = z.looseObject({
  toolCallId: z.string(),
  _meta: z.looseObject({ terminal_output_delta: z.looseObject({ data: z.string() }) }),
})

const FENCE = /^\s*(```|~~~)/

function settledLength(text: string): number {
  let open = false
  let openAt = 0
  let at = 0
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) {
      if (!open) openAt = at
      open = !open
    }
    at += line.length + 1
  }
  return open ? openAt : text.length
}

export class UpdateStream {
  private text = ''
  private thought = ''
  private replyText = ''
  private timer: unknown
  private readonly titles = new Map<string, string>()
  private readonly outputs = new Map<string, string>()
  private readonly inputs = new Map<string, unknown>()

  constructor(
    private readonly sink: UpdateSink,
    private readonly clock: Clock,
    private readonly flushMs: number,
    private readonly activity?: ActivityWriter,
  ) {}

  beginTurn(): void {
    this.replyText = ''
  }

  reply(): string {
    return this.replyText
  }

  known(id: string): KnownCall | undefined {
    const title = this.titles.get(id)
    return title === undefined ? undefined : { title, rawInput: this.inputs.get(id) }
  }

  handle(update: unknown): void {
    const head = updateSchema.safeParse(update)
    if (!head.success) return
    switch (head.data.sessionUpdate) {
      case 'agent_message_chunk':
        this.onText(update)
        return
      case 'agent_thought_chunk':
        this.onThought(update)
        return
      case 'tool_call':
        this.onToolCall(update)
        return
      case 'tool_call_update':
        this.onToolUpdate(update)
        return
      case 'usage_update':
        this.onUsage(update)
        return
      case 'current_mode_update':
        this.onMode(update)
        return
      default:
        return
    }
  }

  flush(settledOnly = false): void {
    this.clock.clearTimeout(this.timer)
    this.timer = undefined
    const events: MirrorEvent[] = []
    const cut = settledOnly ? settledLength(this.text) : this.text.length
    const text = this.text.slice(0, cut)
    if (this.thought !== '') events.push({ kind: 'thought', text: this.thought })
    if (text !== '') events.push({ kind: 'text', text })
    this.thought = ''
    this.text = this.text.slice(cut)
    if (this.text !== '') this.arm()
    if (events.length > 0) this.sink.mirror(events)
  }

  dispose(): void {
    this.clock.clearTimeout(this.timer)
    this.timer = undefined
  }

  private chunkText(update: unknown): string | undefined {
    const parsed = chunkSchema.safeParse(update)
    if (!parsed.success || parsed.data.content.type !== 'text') return undefined
    return parsed.data.content.text
  }

  private onText(update: unknown): void {
    const text = this.chunkText(update)
    if (text === undefined) return
    const mode = MODE_UPDATE_TEXT.exec(text)
    if (mode !== null) {
      if (mode[1] !== undefined && mode[1] !== '') this.sink.mode(mode[1])
      return
    }
    this.text += text
    this.replyText += text
    this.activity?.messageChunk(text)
    this.arm()
  }

  private onThought(update: unknown): void {
    const text = this.chunkText(update)
    if (text === undefined) return
    if (RETRY_NOTICE.test(text)) {
      this.sink.log(`retry notice: ${text.trim()}`)
      return
    }
    this.thought += text
    this.activity?.thoughtChunk(text)
    this.arm()
  }

  private onToolCall(update: unknown): void {
    const parsed = toolSchema.safeParse(update)
    if (!parsed.success) return
    this.flush()
    const tool = parsed.data
    const title = tool.title ?? tool.kind ?? ''
    this.titles.set(tool.toolCallId, title)
    if (tool.rawInput != null) this.inputs.set(tool.toolCallId, tool.rawInput)
    this.activity?.toolCall(shownOf(tool))
    this.sink.mirror([{ kind: 'tool_call', id: tool.toolCallId, tool: title, summary: summaryOf(tool) }])
  }

  private onToolUpdate(update: unknown): void {
    const parsed = toolSchema.safeParse(update)
    if (!parsed.success) return
    this.collect(update)
    const done = parsed.data.status === 'completed' || parsed.data.status === 'failed'
    const tool = done ? this.withOutput(parsed.data) : parsed.data
    if (tool.title !== undefined) this.titles.set(tool.toolCallId, tool.title)
    this.activity?.toolUpdate(shownOf(tool))
    if (!done) return
    this.inputs.delete(tool.toolCallId)
    this.flush()
    this.sink.mirror([
      {
        kind: 'tool_result',
        id: tool.toolCallId,
        tool: this.titles.get(tool.toolCallId) ?? '',
        output: contentText(tool.content),
        isError: tool.status === 'failed',
      },
    ])
  }

  private collect(update: unknown): void {
    const parsed = terminalSchema.safeParse(update)
    if (!parsed.success) return
    const { toolCallId, _meta } = parsed.data
    this.outputs.set(toolCallId, ((this.outputs.get(toolCallId) ?? '') + _meta.terminal_output_delta.data).slice(0, OUTPUT_MAX))
  }

  private withOutput(tool: z.infer<typeof toolSchema>): z.infer<typeof toolSchema> {
    const text = this.outputs.get(tool.toolCallId)
    this.outputs.delete(tool.toolCallId)
    if (text === undefined || text === '') return tool
    return { ...tool, content: [...(tool.content ?? []), { type: 'content', content: { type: 'text', text } }] }
  }

  private onUsage(update: unknown): void {
    const parsed = usageSchema.safeParse(update)
    if (parsed.success) this.sink.usage(parsed.data.used, parsed.data.size)
  }

  private onMode(update: unknown): void {
    const parsed = modeSchema.safeParse(update)
    if (parsed.success) this.sink.mode(parsed.data.currentModeId)
  }

  private arm(): void {
    if (this.timer !== undefined) return
    this.timer = this.clock.setTimeout(() => {
      this.timer = undefined
      this.flush(true)
    }, this.flushMs)
  }
}
