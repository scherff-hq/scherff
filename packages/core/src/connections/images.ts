import { readCapped } from '../toolkit/relay-support'
import { ERROR_BODY_MAX_BYTES, errorText, toErrorBody } from './translate/response'
import { isRecord } from './translate/signatures'

const NOTE = '[image not shown: this model cannot read images]'
const REFUSALS = [
  /\bimage inputs? (?:is|are) not supported\b/i,
  /\bimage input modality is not enabled\b/i,
  /\bis not a multimodal model\b/i,
  /\bat most 0 image\(s\)/i,
  /\bdoes not support (?:images|image inputs?)\s*(?:[.,;!]|$)/i,
  /\bmissing data required for image input\b/i,
  /\bimage_url is only supported by certain models\b/i,
  /\bno endpoints found that support image input\b/i,
]
const FIRST_FAILED = 400
const DEFAULT_MAX = 200

export function refusesImages(body: string): boolean {
  const text = errorText(body)
  return REFUSALS.some((refusal) => refusal.test(text))
}

function stripped(block: unknown): { block: unknown; found: boolean } {
  if (!isRecord(block)) return { block, found: false }
  if (block.type === 'image') {
    const cache = block.cache_control === undefined ? {} : { cache_control: block.cache_control }
    return { block: { type: 'text', text: NOTE, ...cache }, found: true }
  }
  if (block.type !== 'tool_result' || !Array.isArray(block.content)) return { block, found: false }
  const inner = (block.content as unknown[]).map(stripped)
  return { block: { ...block, content: inner.map((part) => part.block) }, found: inner.some((part) => part.found) }
}

export function withoutImages(body: unknown): Record<string, unknown> | undefined {
  if (!isRecord(body) || !Array.isArray(body.messages)) return undefined
  const messages = (body.messages as unknown[]).map((message) => {
    if (!isRecord(message) || message.role === 'assistant' || !Array.isArray(message.content)) return { message, found: false }
    const content = (message.content as unknown[]).map(stripped)
    return { message: { ...message, content: content.map((part) => part.block) }, found: content.some((part) => part.found) }
  })
  return messages.some((part) => part.found) ? { ...body, messages: messages.map((part) => part.message) } : undefined
}

export async function imageRefusal(upstream: Response): Promise<{ refused: boolean; upstream: Response }> {
  if (upstream.status < FIRST_FAILED) return { refused: false, upstream }
  const { status, headers } = upstream
  const bytes = await readCapped(upstream, ERROR_BODY_MAX_BYTES)
  const text = bytes === undefined ? JSON.stringify(toErrorBody(status, '').body) : new TextDecoder().decode(bytes)
  return { refused: refusesImages(text), upstream: new Response(text, { status, headers }) }
}

export class TextOnlyModels {
  private readonly entries = new Set<string>()

  constructor(private readonly max = DEFAULT_MAX) {}

  add(connectionId: string, model: string): void {
    this.entries.add(JSON.stringify([connectionId, model]))
    for (const oldest of this.entries) {
      if (this.entries.size <= this.max) break
      this.entries.delete(oldest)
    }
  }

  has(connectionId: string, model: string): boolean {
    return this.entries.has(JSON.stringify([connectionId, model]))
  }
}
