import { SKIP_SIGNATURE, isRecord, signatureExtra } from './signatures'
import type { Signatures } from './signatures'

const CHARS_PER_TOKEN = 4
const NO_DOCUMENT = '[document not shown: this connection cannot read documents]'
const PASSED = ['temperature', 'top_p'] as const
const CHOICES = new Map([
  ['auto', 'auto'],
  ['any', 'required'],
  ['none', 'none'],
])

export class TranslateError extends Error {
  override readonly name = 'TranslateError'
}

export interface RequestOptions {
  signatures?: Signatures
  tokenField: 'max_tokens' | 'max_completion_tokens'
}

type Block = Record<string, unknown>
type ChatMessage = Record<string, unknown>

function refused(): TranslateError {
  return new TranslateError('the request is not a Messages request')
}

function blocksOf(content: unknown): Block[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (!Array.isArray(content)) throw refused()
  return (content as unknown[]).filter(isRecord)
}

function textOf(blocks: Block[]): string {
  return blocks.flatMap((block) => (block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n\n')
}

function imageUrl(source: unknown): string | undefined {
  if (!isRecord(source)) return undefined
  if (source.type === 'url' && typeof source.url === 'string') return source.url
  if (source.type !== 'base64' || typeof source.media_type !== 'string' || typeof source.data !== 'string') return undefined
  return `data:${source.media_type};base64,${source.data}`
}

function partOf(block: Block): Block[] {
  if (block.type === 'text' && typeof block.text === 'string') return [{ type: 'text', text: block.text }]
  if (block.type === 'document') return [{ type: 'text', text: NO_DOCUMENT }]
  const url = block.type === 'image' ? imageUrl(block.source) : undefined
  return url === undefined ? [] : [{ type: 'image_url', image_url: { url } }]
}

function toolResult(block: Block): { message: ChatMessage; images: Block[] } {
  const parts = block.content === undefined ? [] : blocksOf(block.content).flatMap(partOf)
  const text = textOf(parts)
  return {
    message: { role: 'tool', tool_call_id: block.tool_use_id, content: block.is_error === true ? `Error: ${text}` : text },
    images: parts.filter((part) => part.type === 'image_url'),
  }
}

function userMessages(content: unknown): ChatMessage[] {
  if (typeof content === 'string') return [{ role: 'user', content }]
  const blocks = blocksOf(content)
  const results = blocks.filter((block) => block.type === 'tool_result').map(toolResult)
  const parts = [...results.flatMap((result) => result.images), ...blocks.flatMap(partOf)]
  const messages = results.map((result) => result.message)
  if (parts.length === 0) return messages
  return [...messages, { role: 'user', content: parts.every((part) => part.type === 'text') ? textOf(parts) : parts }]
}

function toolCalls(blocks: Block[], signatures: Signatures | undefined): ChatMessage[] {
  const uses = blocks.filter((block) => block.type === 'tool_use')
  const stored = uses.map((use) => signatures?.get(String(use.id)))
  const unsigned = signatures !== undefined && stored.every((signature) => signature === undefined)
  return uses.map((use, index) => {
    const signature = unsigned && index === 0 ? SKIP_SIGNATURE : stored[index]
    return {
      id: use.id,
      type: 'function',
      function: { name: use.name, arguments: JSON.stringify(use.input ?? {}) },
      ...(signature === undefined ? {} : signatureExtra(signature)),
    }
  })
}

function assistantMessages(content: unknown, signatures: Signatures | undefined): ChatMessage[] {
  const blocks = blocksOf(content)
  const text = textOf(blocks)
  const calls = toolCalls(blocks, signatures)
  if (calls.length > 0) return [{ role: 'assistant', content: text === '' ? null : text, tool_calls: calls }]
  return text === '' ? [] : [{ role: 'assistant', content: text }]
}

function chatMessages(message: unknown, signatures: Signatures | undefined): ChatMessage[] {
  if (!isRecord(message)) throw refused()
  if (message.role === 'assistant') return assistantMessages(message.content, signatures)
  if (message.role === 'user' || message.role === 'system') return userMessages(message.content)
  throw refused()
}

function systemMessages(system: unknown): ChatMessage[] {
  const text = system === undefined ? '' : textOf(blocksOf(system))
  return text === '' ? [] : [{ role: 'system', content: text }]
}

function functionTool(tool: unknown): ChatMessage[] {
  if (!isRecord(tool) || !isRecord(tool.input_schema)) return []
  const parameters = Object.fromEntries(Object.entries(tool.input_schema).filter(([key]) => key !== '$schema'))
  const description = typeof tool.description === 'string' ? { description: tool.description } : {}
  return [{ type: 'function', function: { name: tool.name, ...description, parameters } }]
}

function namedChoice(name: unknown, tools: ChatMessage[]): ChatMessage | undefined {
  const sent = tools.some((tool) => isRecord(tool.function) && tool.function.name === name)
  return sent ? { type: 'function', function: { name } } : undefined
}

function choiceFields(choice: unknown, tools: ChatMessage[]): ChatMessage {
  if (!isRecord(choice)) return {}
  const named = choice.type === 'tool' ? namedChoice(choice.name, tools) : CHOICES.get(String(choice.type))
  return {
    ...(named === undefined ? {} : { tool_choice: named }),
    ...(choice.disable_parallel_tool_use === true ? { parallel_tool_calls: false } : {}),
  }
}

function toolFields(body: Record<string, unknown>): ChatMessage {
  const tools = Array.isArray(body.tools) ? (body.tools as unknown[]).flatMap(functionTool) : []
  return tools.length === 0 ? {} : { tools, ...choiceFields(body.tool_choice, tools) }
}

function sampling(body: Record<string, unknown>, tokenField: RequestOptions['tokenField']): ChatMessage {
  const stop = Array.isArray(body.stop_sequences) && body.stop_sequences.length > 0 ? { stop: body.stop_sequences as unknown[] } : {}
  return {
    ...(body.max_tokens === undefined ? {} : { [tokenField]: body.max_tokens }),
    ...Object.fromEntries(PASSED.filter((key) => body[key] !== undefined).map((key) => [key, body[key]])),
    ...stop,
    ...(body.stream === true ? { stream: true, stream_options: { include_usage: true } } : {}),
  }
}

export function toChatRequest(body: unknown, options: RequestOptions): Record<string, unknown> {
  if (!isRecord(body) || typeof body.model !== 'string' || !Array.isArray(body.messages)) throw refused()
  const history = (body.messages as unknown[]).flatMap((message) => chatMessages(message, options.signatures))
  return {
    model: body.model,
    messages: [...systemMessages(body.system), ...history],
    ...toolFields(body),
    ...sampling(body, options.tokenField),
  }
}

export function estimateTokens(body: unknown): number {
  if (!isRecord(body)) return 0
  const parts = [body.system, body.messages, body.tools].filter((part) => part !== undefined)
  const length = parts.reduce<number>((total, part) => total + JSON.stringify(part).length, 0)
  return Math.ceil(length / CHARS_PER_TOKEN)
}
