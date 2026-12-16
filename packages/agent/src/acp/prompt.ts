import { isAbsolute, relative, resolve } from 'node:path'

export interface PromptBlock {
  type: string
  [key: string]: unknown
}

export interface PromptContext {
  inboxDir: string | undefined
  image: boolean
}

const UPLOAD_LINE = /^Sent (an image|a file): (.+)$/

function insideInbox(path: string, inboxDir: string): boolean {
  if (!isAbsolute(path)) return false
  const rel = relative(resolve(inboxDir), resolve(path))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function captionOf(rest: string[]): string | undefined {
  const caption = rest.join('\n').replace(/^Caption: /, '')
  return caption === '' ? undefined : caption
}

export async function buildPrompt(text: string, context: PromptContext): Promise<PromptBlock[]> {
  const [first = '', ...rest] = text.split('\n')
  const match = UPLOAD_LINE.exec(first)
  const path = match?.[2]
  if (match === null || path === undefined || context.inboxDir === undefined || !insideInbox(path, context.inboxDir)) return [{ type: 'text', text }]
  const file = Bun.file(path)
  const caption = captionOf(rest)
  const blocks: PromptBlock[] = []
  if (match[1] === 'an image' && context.image) {
    const mimeType = file.type.split(';')[0] ?? 'application/octet-stream'
    blocks.push({ type: 'image', data: Buffer.from(await file.bytes()).toString('base64'), mimeType })
  } else {
    blocks.push({ type: 'resource_link', uri: `file://${path}`, name: path.split('/').pop() ?? path })
  }
  if (caption !== undefined) blocks.push({ type: 'text', text: caption })
  return blocks
}
