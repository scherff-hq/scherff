import { MODEL_BODY_MAX_BYTES } from '@scherff/protocol'
import type { NoticeCode, NoticeParams } from '@scherff/sdk'
import { errorDetails, safeMessage } from '../connections/translate/response'
import { isRecord } from '../connections/translate/signatures'
import { readCapped } from '../toolkit/relay-support'

const ERROR_MAX_BYTES = 64 * 1024
const TOO_LARGE = 413

export type Outcome = { kind: 'done'; cut: boolean } | { kind: 'failed'; code: NoticeCode; params?: NoticeParams } | { kind: 'aborted' }

const BY_TYPE = new Map<unknown, NoticeCode>([
  ['authentication_error', 'chat_key_rejected'],
  ['permission_error', 'chat_key_rejected'],
  ['rate_limit_error', 'chat_limit'],
  ['billing_error', 'chat_limit'],
  ['overloaded_error', 'chat_unreachable'],
  ['request_too_large', 'chat_too_long'],
])
const BY_STATUS = new Map<number, NoticeCode>([
  [401, 'chat_key_rejected'],
  [402, 'chat_limit'],
  [403, 'chat_key_rejected'],
  [429, 'chat_limit'],
  [502, 'chat_unreachable'],
  [503, 'chat_unreachable'],
  [504, 'chat_unreachable'],
  [529, 'chat_unreachable'],
])
const UNREACHABLE = /could not be reached/i
const PROMPT_TOO_LONG = /prompt is too long/i

function failed(body: unknown, status: number): Outcome {
  const { message, type } = errorDetails(body)
  const text = message ?? ''
  if (status === TOO_LARGE || PROMPT_TOO_LONG.test(text)) return { kind: 'failed', code: 'chat_too_long' }
  const code = BY_TYPE.get(type) ?? BY_STATUS.get(status) ?? (UNREACHABLE.test(text) ? 'chat_unreachable' : undefined)
  if (code !== undefined) return { kind: 'failed', code }
  return { kind: 'failed', code: 'chat_failed', params: { reason: safeMessage(text === '' ? `status ${String(status)}` : text) } }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const broken = (reason: string): Outcome => ({ kind: 'failed', code: 'chat_failed', params: { reason } })

class Events {
  private pending = ''
  private total = 0
  private block: unknown
  private cut = false
  private readonly decoder = new TextDecoder()

  constructor(private readonly add: (text: string) => void) {}

  write(bytes: Uint8Array): Outcome | undefined {
    this.total += bytes.byteLength
    if (this.total > MODEL_BODY_MAX_BYTES) return broken('the answer is too large')
    const lines = (this.pending + this.decoder.decode(bytes, { stream: true })).split('\n')
    this.pending = lines.pop() ?? ''
    for (const line of lines) {
      const event = line.startsWith('data:') ? parsed(line.slice('data:'.length)) : undefined
      const outcome = isRecord(event) ? this.event(event) : undefined
      if (outcome !== undefined) return outcome
    }
    return undefined
  }

  private event(event: Record<string, unknown>): Outcome | undefined {
    if (event.type === 'error') return failed(event, 0)
    if (event.type === 'message_stop') return { kind: 'done', cut: this.cut }
    const delta = isRecord(event.delta) ? event.delta : {}
    if (event.type === 'message_delta') this.cut = delta.stop_reason === 'max_tokens'
    if (event.type === 'content_block_delta' && delta.type === 'text_delta' && typeof delta.text === 'string') this.text(event.index, delta.text)
    return undefined
  }

  private text(index: unknown, text: string): void {
    if (text === '') return
    const separator = this.block === undefined || this.block === index ? '' : '\n\n'
    this.block = index
    this.add(separator + text)
  }
}

async function whole(response: Response, add: (text: string) => void): Promise<Outcome> {
  const bytes = await readCapped(response, response.ok ? MODEL_BODY_MAX_BYTES : ERROR_MAX_BYTES)
  const body = parsed(new TextDecoder().decode(bytes))
  if (!response.ok || !isRecord(body) || !Array.isArray(body.content)) return failed(body, response.status)
  const blocks = (body.content as unknown[]).filter(isRecord)
  const text = blocks.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n\n')
  if (text !== '') add(text)
  return { kind: 'done', cut: body.stop_reason === 'max_tokens' }
}

async function streamed(body: ReadableStream<Uint8Array>, add: (text: string) => void, signal: AbortSignal): Promise<Outcome> {
  const reader = body.getReader()
  const cancel = (): void => {
    reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', cancel)
  const aborted = (): boolean => signal.aborted
  const events = new Events(add)
  try {
    for (;;) {
      if (aborted()) return { kind: 'aborted' }
      const read = await reader.read().catch(() => undefined)
      if (aborted()) return { kind: 'aborted' }
      if (read === undefined || read.done) return broken('the answer ended early')
      const outcome = events.write(read.value)
      if (outcome !== undefined) return outcome
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

export async function readAnswer(response: Response, add: (text: string) => void, signal: AbortSignal): Promise<Outcome> {
  const events = response.ok && (response.headers.get('content-type')?.startsWith('text/event-stream') ?? false)
  return events && response.body !== null ? streamed(response.body, add, signal) : whole(response, add)
}
