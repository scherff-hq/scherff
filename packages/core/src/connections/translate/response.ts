import { maskSecrets } from '../../util/log'
import { TranslateError } from './request'
import { isRecord, signatureOf } from './signatures'
import type { Signatures } from './signatures'

export const ERROR_BODY_MAX_BYTES = 64 * 1024
const MESSAGE_MAX = 500
const GOOGLE_KEY = /\bAIza[\w-]{8,}/g
const QUERY_KEY = /([?&]key=)[^&\s"']+/gi
const TOO_LONG = /maximum context length|input token (?:count|limit)|exceeds the available context size/i
const TOO_LONG_CODES = new Set<unknown>(['context_length_exceeded', 'exceed_context_size_error'])
const NOT_TOO_LONG = new Set([401, 403, 429])
const BAD_REQUEST = 400
const ERROR_TYPES = new Map([
  [400, 'invalid_request_error'],
  [401, 'authentication_error'],
  [402, 'billing_error'],
  [403, 'permission_error'],
  [404, 'not_found_error'],
  [413, 'request_too_large'],
  [422, 'invalid_request_error'],
  [429, 'rate_limit_error'],
  [503, 'overloaded_error'],
  [529, 'overloaded_error'],
])

export interface AnswerOptions {
  model: string
  signatures?: Signatures
  key?: string | undefined
  newId(): string
}

export interface ErrorAnswer {
  status: number
  body: { type: 'error'; error: { type: string; message: string } }
}

export function maskKey(text: string, key: string | undefined): string {
  return key === undefined || key === '' ? text : text.replaceAll(key, '***')
}

export function safeMessage(text: string, key?: string): string {
  return maskSecrets(maskKey(text, key)).replace(GOOGLE_KEY, 'AIza***').replace(QUERY_KEY, '$1***').slice(0, MESSAGE_MAX)
}

export function stopReason(finish: unknown, calledTool: boolean): string {
  if (finish === 'length') return 'max_tokens'
  if (calledTool) return 'tool_use'
  return finish === 'content_filter' ? 'refusal' : 'end_turn'
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export function usageOf(usage: unknown): { input_tokens: number; cache_read_input_tokens: number; output_tokens: number } {
  const all = isRecord(usage) ? usage : {}
  const details = isRecord(all.prompt_tokens_details) ? all.prompt_tokens_details : {}
  const cached = count(details.cached_tokens)
  return {
    input_tokens: Math.max(0, count(all.prompt_tokens) - cached),
    cache_read_input_tokens: cached,
    output_tokens: count(all.completion_tokens),
  }
}

export function argumentText(value: unknown): string {
  if (typeof value === 'string') return value
  return isRecord(value) ? JSON.stringify(value) : ''
}

export function parseArguments(text: string): Record<string, unknown> | undefined {
  if (text.trim() === '') return {}
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function toolUse(call: unknown, options: AnswerOptions, cut: boolean): Record<string, unknown>[] {
  const fn = isRecord(call) && isRecord(call.function) ? call.function : undefined
  const input = parseArguments(argumentText(fn?.arguments))
  if (typeof fn?.name !== 'string' || fn.name === '' || input === undefined) {
    if (cut) return []
    throw new TranslateError('the model service sent a tool call that could not be read')
  }
  const id = `toolu_${options.newId()}`
  const signature = signatureOf(call)
  if (signature !== undefined) options.signatures?.set(id, signature)
  return [{ type: 'tool_use', id, name: fn.name, input }]
}

export function toMessage(body: unknown, options: AnswerOptions): Record<string, unknown> {
  const choices = isRecord(body) && Array.isArray(body.choices) ? (body.choices as unknown[]) : []
  const choice = choices[0]
  if (!isRecord(body) || !isRecord(choice) || !isRecord(choice.message)) throw new TranslateError('the model service did not send an answer')
  const { content, tool_calls: calls } = choice.message
  const id = `msg_${options.newId()}`
  const text = typeof content === 'string' && content !== '' ? [{ type: 'text', text: content }] : []
  const tools = Array.isArray(calls) ? (calls as unknown[]).flatMap((call) => toolUse(call, options, choice.finish_reason === 'length')) : []
  return {
    id,
    type: 'message',
    role: 'assistant',
    model: options.model,
    content: [...text, ...tools],
    stop_reason: stopReason(choice.finish_reason, tools.length > 0),
    stop_sequence: null,
    usage: usageOf(body.usage),
  }
}

function parsedError(body: string): unknown {
  try {
    const parsed: unknown = JSON.parse(body)
    return Array.isArray(parsed) ? (parsed as unknown[])[0] : parsed
  } catch {
    return undefined
  }
}

export function errorDetails(value: unknown): { message: string | undefined; code: unknown; type: unknown } {
  const outer = isRecord(value) ? value : {}
  if (typeof outer.error === 'string') return { message: outer.error, code: outer.code, type: outer.type }
  const error = isRecord(outer.error) ? outer.error : outer
  return { message: typeof error.message === 'string' ? error.message : undefined, code: error.code, type: error.type }
}

export function errorText(body: string): string {
  return errorDetails(parsedError(body)).message ?? body
}

export function isTooLong(status: number, body: string): boolean {
  const { message, code, type } = errorDetails(parsedError(body))
  return TOO_LONG_CODES.has(code) || TOO_LONG_CODES.has(type) || (!NOT_TOO_LONG.has(status) && TOO_LONG.test(message ?? body))
}

export function toErrorBody(status: number, body: string, key?: string): ErrorAnswer {
  const { message } = errorDetails(parsedError(body))
  const text = safeMessage((message ?? body.trim()) || `the model service answered with status ${String(status)}`, key)
  const tooLong = isTooLong(status, body)
  return {
    status: tooLong ? BAD_REQUEST : status,
    body: {
      type: 'error',
      error: {
        type: tooLong ? 'invalid_request_error' : (ERROR_TYPES.get(status) ?? 'api_error'),
        message: tooLong ? `prompt is too long: ${text}` : text,
      },
    },
  }
}
