import type { MirrorEvent } from '@scherff/protocol'
import { isObject, parseObject, type JsonObject } from './json'

export const PROMPT_TOO_LONG = 'Prompt is too long'
export const IMAGE_PLACEHOLDER = '[image]'

const SUMMARY_COMMAND_CHARS = 120

export function toolSummary(tool: string, input: unknown): string {
  if (!isObject(input)) return tool
  if (tool === 'Bash' && typeof input.command === 'string') return `$ ${(input.command.split('\n')[0] ?? '').slice(0, SUMMARY_COMMAND_CHARS)}`
  if ((tool === 'Edit' || tool === 'Write' || tool === 'Read') && typeof input.file_path === 'string') return input.file_path
  if ((tool === 'Grep' || tool === 'Glob') && typeof input.pattern === 'string') return input.pattern
  return tool
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content as unknown[]) {
    if (!isObject(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (block.type === 'image') parts.push(IMAGE_PLACEHOLDER)
  }
  return parts.join('\n')
}

interface PromptParts {
  text: string
  images: number
}

function promptParts(content: unknown): PromptParts {
  if (typeof content === 'string') return { text: content, images: 0 }
  if (!Array.isArray(content)) return { text: '', images: 0 }
  const texts: string[] = []
  let images = 0
  for (const block of content as unknown[]) {
    if (!isObject(block)) continue
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text)
    else if (block.type === 'image') images += 1
  }
  return { text: texts.join('\n'), images }
}

function isHumanTerminalLine(obj: JsonObject): boolean {
  return obj.type === 'user' && obj.isMeta !== true && isObject(obj.origin) && obj.origin.kind === 'human'
}

const CHANNEL_SCHERFF = /<channel\b[^>]*\bsource="scherff"/

function isNoisePrompt(text: string): boolean {
  return text.startsWith('<command-') || text.startsWith('<local-command') || CHANNEL_SCHERFF.test(text)
}

function terminalPrompt(obj: JsonObject, content: unknown): MirrorEvent | undefined {
  if (!isHumanTerminalLine(obj)) return undefined
  const parts = promptParts(content)
  const text = parts.text.trim()
  if (!text || isNoisePrompt(text)) return undefined
  return parts.images > 0 ? { kind: 'prompt', text, images: parts.images } : { kind: 'prompt', text }
}

export function isUsageLimit(obj: JsonObject): boolean {
  return obj.type === 'assistant' && obj.isApiErrorMessage === true && obj.apiError === 'usage_limit_reached'
}

export function isPromptTooLong(obj: JsonObject): boolean {
  if (obj.type !== 'assistant' || obj.isApiErrorMessage !== true || obj.error !== 'invalid_request' || !isObject(obj.message)) return false
  const content = obj.message.content
  return (
    Array.isArray(content) &&
    (content as unknown[]).some((b) => isObject(b) && b.type === 'text' && typeof b.text === 'string' && b.text.startsWith(PROMPT_TOO_LONG))
  )
}

function assistantBlockEvent(block: unknown, showThinking: boolean, toolNames?: Map<string, string>): MirrorEvent | undefined {
  if (!isObject(block)) return undefined
  if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) return { kind: 'text', text: block.text }
  if (showThinking && block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) return { kind: 'text', text: block.thinking }
  if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
    toolNames?.set(block.id, block.name)
    return { kind: 'tool_call', id: block.id, tool: block.name, summary: toolSummary(block.name, block.input) }
  }
  return undefined
}

function assistantEvents(obj: JsonObject, content: unknown[], line: string, toolNames?: Map<string, string>): MirrorEvent[] {
  const events: MirrorEvent[] = []
  const showThinking = obj.thinkingDisplay === 'updates'
  for (const block of content) {
    const event = assistantBlockEvent(block, showThinking, toolNames)
    if (event) events.push(event)
  }
  const id = typeof obj.uuid === 'string' ? obj.uuid : line
  if (isUsageLimit(obj)) events.push({ kind: 'limit', id })
  if (isPromptTooLong(obj)) events.push({ kind: 'too_long', id })
  return events
}

function resultEvents(content: unknown[], toolNames?: Map<string, string>): MirrorEvent[] {
  const events: MirrorEvent[] = []
  for (const block of content) {
    if (!isObject(block) || block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
    events.push({
      kind: 'tool_result',
      id: block.tool_use_id,
      tool: toolNames?.get(block.tool_use_id) ?? 'tool',
      output: resultText(block.content),
      isError: block.is_error === true,
    })
  }
  return events
}

export function parseTranscriptLine(line: string, toolNames?: Map<string, string>): MirrorEvent[] {
  const obj = parseObject(line)
  if (!obj || obj.isSidechain === true || !isObject(obj.message)) return []
  const content = obj.message.content
  const prompt = terminalPrompt(obj, content)
  if (prompt) return [prompt]
  if (!Array.isArray(content)) return []
  if (obj.type === 'assistant') return assistantEvents(obj, content as unknown[], line, toolNames)
  if (obj.type === 'user') return resultEvents(content as unknown[], toolNames)
  return []
}
