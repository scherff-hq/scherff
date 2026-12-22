import { MODEL_BODY_MAX_BYTES } from '@scherff/protocol'
import { argumentText, errorDetails, parseArguments, safeMessage, stopReason, usageOf } from './response'
import type { AnswerOptions } from './response'
import { isRecord, signatureOf } from './signatures'

const DONE = '[DONE]'
const CUT_OFF = 'the model service ended the answer early'
const UNREADABLE = 'the model service sent data that could not be read'
const BROKEN_CALL = 'the model service sent a tool call that could not be read'
const FAILED = 'the answer of the model service could not be translated'
const TOO_MUCH = 'the model service sent more data than can be held'

type Emit = (type: string, data?: Record<string, unknown>) => void

interface Block {
  kind: 'text' | 'tool'
  content: string
  started: boolean
  id: string
  name: string
  upstream: string
}

class StreamFailure extends Error {}

function capped(bytes: number): number {
  if (bytes > MODEL_BODY_MAX_BYTES) throw new StreamFailure(TOO_MUCH)
  return bytes
}

function continues(block: Block, indexed: boolean, name: string, upstream: string): boolean {
  if (name === '') return true
  if (upstream !== '' && block.upstream !== '') return upstream === block.upstream
  return indexed && (block.name === '' || block.name === name)
}

function textBlock(): Block {
  return { kind: 'text', content: '', started: false, id: '', name: '', upstream: '' }
}

class Blocks {
  calledTool = false
  private held = 0
  private index = 0
  private open: Block | undefined
  private readonly waiting: Block[] = []
  private readonly calls = new Map<number, Block>()
  private last: Block | undefined

  constructor(
    private readonly options: AnswerOptions,
    private readonly emit: Emit,
  ) {}

  text(value: string): void {
    let block = this.waiting.at(-1) ?? this.open
    if (block?.kind !== 'text') {
      block = textBlock()
      this.add(block)
    }
    this.push(block, value)
  }

  call(fragment: unknown): void {
    if (!isRecord(fragment)) throw new StreamFailure(BROKEN_CALL)
    const fn = isRecord(fragment.function) ? fragment.function : {}
    const name = typeof fn.name === 'string' ? fn.name : ''
    const block = this.blockFor(fragment, name)
    if (block.name === '') {
      block.name = name
      this.hold(name)
    }
    const signature = signatureOf(fragment)
    if (signature !== undefined) this.options.signatures?.set(block.id, signature)
    this.push(block, argumentText(fn.arguments))
  }

  finish(cut: boolean): void {
    if (this.open !== undefined && (this.open.started || !cut)) this.close(this.open, cut)
    for (const block of this.waiting) {
      if (cut && block.kind === 'tool' && (block.name === '' || parseArguments(block.content) === undefined)) continue
      this.open = block
      this.begin(block)
      this.close(block, cut)
    }
  }

  private blockFor(fragment: Record<string, unknown>, name: string): Block {
    const index = typeof fragment.index === 'number' ? fragment.index : undefined
    const upstream = typeof fragment.id === 'string' ? fragment.id : ''
    const known = index === undefined ? this.last : this.calls.get(index)
    if (known !== undefined && continues(known, index !== undefined, name, upstream)) return known
    const block: Block = { kind: 'tool', content: '', started: false, id: `toolu_${this.options.newId()}`, name, upstream }
    if (index !== undefined) this.calls.set(index, block)
    this.last = block
    this.calledTool = true
    this.hold(block.id + name + upstream)
    this.add(block)
    return block
  }

  private add(block: Block): void {
    if (this.open?.kind === 'tool') {
      this.waiting.push(block)
      return
    }
    if (this.open !== undefined) this.close(this.open)
    this.open = block
    this.begin(block)
  }

  private push(block: Block, value: string): void {
    if (value === '' && (block.started || block.name === '')) return
    if (block.kind === 'tool' || this.open !== block) {
      this.hold(value)
      block.content += value
    }
    if (this.open !== block) return
    if (block.started) this.delta(block, value)
    else this.begin(block)
  }

  private hold(value: string): void {
    this.held = capped(this.held + Buffer.byteLength(value))
  }

  private begin(block: Block): void {
    if (block.kind === 'tool' && block.name === '') return
    block.started = true
    const start = block.kind === 'text' ? { type: 'text', text: '' } : { type: 'tool_use', id: block.id, name: block.name, input: {} }
    this.emit('content_block_start', { index: this.index, content_block: start })
    if (block.content !== '') this.delta(block, block.content)
  }

  private delta(block: Block, value: string): void {
    const delta = block.kind === 'text' ? { type: 'text_delta', text: value } : { type: 'input_json_delta', partial_json: value }
    this.emit('content_block_delta', { index: this.index, delta })
  }

  private close(block: Block, cut = false): void {
    if (!cut && (!block.started || (block.kind === 'tool' && parseArguments(block.content) === undefined))) throw new StreamFailure(BROKEN_CALL)
    if (block.kind === 'tool' && block.content === '') this.delta(block, '{}')
    this.emit('content_block_stop', { index: this.index })
    this.index += 1
  }
}

class Translation {
  ended = false
  private readonly decoder = new TextDecoder()
  private readonly blocks: Blocks
  private pending = ''
  private pendingBytes = 0
  private finishReason: string | undefined
  private usage: unknown

  constructor(
    private readonly options: AnswerOptions,
    private readonly emit: Emit,
  ) {
    this.blocks = new Blocks(options, emit)
  }

  begin(): void {
    this.guard(() => {
      this.emit('message_start', {
        message: {
          id: `msg_${this.options.newId()}`,
          type: 'message',
          role: 'assistant',
          model: this.options.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        },
      })
    })
  }

  write(bytes: Uint8Array): void {
    this.guard(() => {
      const piece = this.decoder.decode(bytes, { stream: true })
      this.pending += piece
      if (!piece.includes('\n')) {
        this.pendingBytes = capped(this.pendingBytes + bytes.length)
        return
      }
      const lines = this.pending.split('\n')
      this.pending = lines.pop() ?? ''
      for (const line of lines) {
        capped(Buffer.byteLength(line))
        this.line(line, false)
        if (this.ended) return
      }
      this.pendingBytes = capped(Buffer.byteLength(this.pending))
    })
  }

  end(): void {
    this.guard(() => {
      this.line(this.pending + this.decoder.decode(), true)
      if (this.ended) return
      if (this.finishReason === undefined) throw new StreamFailure(CUT_OFF)
      this.complete()
    })
  }

  private guard(work: () => void): void {
    if (this.ended) return
    try {
      work()
    } catch (e) {
      this.ended = true
      this.emit('error', { error: { type: 'api_error', message: e instanceof StreamFailure ? e.message : FAILED } })
    }
  }

  private line(raw: string, partial: boolean): void {
    if (!raw.startsWith('data:')) return
    const data = raw.slice('data:'.length).trim()
    if (data === '') return
    if (data === DONE) {
      this.complete()
      return
    }
    let chunk: unknown
    try {
      chunk = JSON.parse(data)
    } catch {
      if (partial) return
      throw new StreamFailure(UNREADABLE)
    }
    this.chunk(chunk)
  }

  private chunk(chunk: unknown): void {
    if (!isRecord(chunk)) throw new StreamFailure(UNREADABLE)
    if (chunk.error !== undefined && chunk.error !== null)
      throw new StreamFailure(safeMessage(errorDetails(chunk).message ?? 'the model service reported an error', this.options.key))
    if (isRecord(chunk.usage)) this.usage = chunk.usage
    const choice = Array.isArray(chunk.choices) ? (chunk.choices as unknown[])[0] : undefined
    if (!isRecord(choice)) return
    if (isRecord(choice.delta)) this.delta(choice.delta)
    if (typeof choice.finish_reason === 'string') this.finishReason = choice.finish_reason
  }

  private delta(delta: Record<string, unknown>): void {
    if (typeof delta.content === 'string' && delta.content !== '') this.blocks.text(delta.content)
    if (!Array.isArray(delta.tool_calls)) return
    for (const fragment of delta.tool_calls as unknown[]) this.blocks.call(fragment)
  }

  private complete(): void {
    this.blocks.finish(this.finishReason === 'length')
    this.emit('message_delta', {
      delta: { stop_reason: stopReason(this.finishReason, this.blocks.calledTool), stop_sequence: null },
      usage: usageOf(this.usage),
    })
    this.emit('message_stop')
    this.ended = true
  }
}

export function toMessageStream(body: ReadableStream<Uint8Array>, options: AnswerOptions): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  const encoder = new TextEncoder()
  const queue: string[] = []
  let cancelled = false
  const translation = new Translation(options, (type, data = {}) => {
    queue.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
  })
  const release = (): void => {
    reader.cancel().catch(() => undefined)
  }
  const flush = (controller: ReadableStreamDefaultController<Uint8Array>): void => {
    for (const event of queue.splice(0)) controller.enqueue(encoder.encode(event))
    if (!translation.ended) return
    controller.close()
    release()
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      translation.begin()
      flush(controller)
    },
    async pull(controller) {
      while (queue.length === 0 && !translation.ended) {
        const read = await reader.read().catch(() => undefined)
        if (cancelled) return
        if (read === undefined || read.done) translation.end()
        else translation.write(read.value)
      }
      flush(controller)
    },
    cancel() {
      cancelled = true
      release()
    },
  })
}
