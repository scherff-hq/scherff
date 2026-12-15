export type JsonObject = Record<string, unknown>

export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseObject(line: string): JsonObject | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    return isObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

const CHANNEL_INNER = /^<channel\b[^>]*>([\s\S]*?)<\/channel>\s*$/

function blocksText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const blocks = content as unknown[]
  if (!blocks.every((b) => isObject(b) && b.type === 'text')) return ''
  return blocks.map((b) => (b as { text: string }).text).join('\n')
}

function acceptedOrigin(obj: JsonObject): 'human' | 'channel' | undefined {
  const origin = isObject(obj.origin) ? obj.origin.kind : undefined
  if (origin === 'channel') return 'channel'
  if (origin === undefined || origin === 'human') return obj.isMeta === true ? undefined : 'human'
  return undefined
}

function isNoise(text: string): boolean {
  return !text || text.startsWith('<command-') || text.startsWith('<local-command') || text.startsWith('<task-notification')
}

export function userPrompt(obj: JsonObject): string | undefined {
  if (obj.type !== 'user' || obj.isCompactSummary === true || !isObject(obj.message)) return undefined
  const origin = acceptedOrigin(obj)
  if (!origin) return undefined
  let text = blocksText(obj.message.content).trim()
  const inner = CHANNEL_INNER.exec(text)
  if (inner) text = (inner[1] ?? '').trim()
  else if (origin === 'channel') return undefined
  return isNoise(text) ? undefined : text
}

export function assistantText(obj: JsonObject): string | undefined {
  if (obj.type !== 'assistant' || !isObject(obj.message) || !Array.isArray(obj.message.content)) return undefined
  const texts = (obj.message.content as unknown[])
    .filter((b): b is { text: string } => isObject(b) && b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '')
    .map((b) => b.text)
  return texts.length ? texts.join('\n\n') : undefined
}

export function endsTurn(lines: string[]): boolean {
  let prompt = -1
  let reply = -1
  lines.forEach((line, i) => {
    const obj = parseObject(line)
    if (!obj || obj.isSidechain === true) return
    if (userPrompt(obj) !== undefined) prompt = i
    if (assistantText(obj) !== undefined) reply = i
  })
  return prompt === -1 || reply > prompt
}
