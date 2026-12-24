import { CHAT_PLUGIN } from '@scherff/sdk'
import type { Message, Ulid } from '@scherff/sdk'
import { FILE_PUT_MAX_BYTES, MODEL_BODY_MAX_BYTES } from '@scherff/protocol'
import type { Store } from '../store/store'
import { attachmentOf } from './attachments'
import type { FileBlock } from './attachments'
import type { ChatState } from './state'

const PAGE = 200
const CHARS_PER_TOKEN = 4
const IMAGE_TOKENS = 1600
const FULL_SHARE = 0.8
const BODY_SHARE = 0.9

type Part = { type: 'text'; text: string } | { type: 'image'; name: string; source: { type: 'base64'; media_type: string; data: string } }

interface Said {
  id: Ulid
  parts: Part[]
}

export interface Turn {
  said: Said[]
  answer?: string
}

async function allMessages(store: Store, conversationId: Ulid): Promise<Message[]> {
  let found: Message[] = []
  for (let beforeId: Ulid | undefined; ;) {
    const page = await store.messages.page(conversationId, { limit: PAGE, ...(beforeId === undefined ? {} : { beforeId }) })
    found = [...page, ...found]
    beforeId = page[0]?.id
    if (page.length < PAGE) return found.filter((message) => message.deletedAt === undefined)
  }
}

async function filePart(store: Store, block: FileBlock): Promise<Part[]> {
  const attachment = await attachmentOf(store.files, block)
  const caption: Part[] = block.caption === undefined || block.caption === '' ? [] : [{ type: 'text', text: block.caption }]
  if (attachment.kind === 'refused') return caption
  if (attachment.kind === 'gone') return [...caption, { type: 'text', text: `[file no longer available: ${block.name}]` }]
  if (attachment.kind === 'text') return [...caption, { type: 'text', text: `File ${block.name}:\n\n${attachment.text}` }]
  return [...caption, { type: 'image', name: block.name, source: { type: 'base64', media_type: attachment.mime, data: attachment.data } }]
}

async function partsOf(store: Store, message: Message): Promise<Part[]> {
  const parts: Part[] = []
  for (const block of message.blocks) {
    if (block.type === 'markdown' && block.text !== '') parts.push({ type: 'text', text: block.text })
    if (block.type === 'file') parts.push(...(await filePart(store, block)))
  }
  return parts
}

function answerText(message: Message): string | undefined {
  const first = message.blocks[0]
  return first?.type === 'markdown' ? first.text : undefined
}

export async function turnsOf(store: Store, conversationId: Ulid, after: ChatState['after']): Promise<Turn[]> {
  const messages = await allMessages(store, conversationId)
  const said: Said[] = []
  for (const message of messages) {
    if (message.author.kind === 'user') said.push({ id: message.id, parts: await partsOf(store, message) })
  }
  const answers = messages
    .filter((m) => m.author.kind === 'plugin' && m.author.plugin === CHAT_PLUGIN && after[m.id] !== undefined)
    .map((m) => ({ upTo: after[m.id] ?? '', text: answerText(m) ?? '' }))
    .sort((a, b) => a.upTo.localeCompare(b.upTo))
  const turns: Turn[] = []
  let at = 0
  for (const answer of answers) {
    const group = said.slice(at).filter((one) => one.id <= answer.upTo)
    if (group.length > 0) turns.push({ said: group, answer: answer.text })
    at += group.length
  }
  if (at < said.length) turns.push({ said: said.slice(at) })
  return turns.filter((turn) => turn.said.some((one) => one.parts.length > 0))
}

export function newestAsk(turns: Turn[], asked: Ulid | undefined): Ulid | undefined {
  const open = turns.at(-1)
  if (open === undefined || open.answer !== undefined) return undefined
  const fresh = open.said.some((one) => one.parts.length > 0 && (asked === undefined || one.id > asked))
  return fresh ? open.said.at(-1)?.id : undefined
}

function sizeOf(turn: Turn): { tokens: number; bytes: number } {
  let chars = turn.answer?.length ?? 0
  let images = 0
  let bytes = turn.answer?.length ?? 0
  for (const part of turn.said.flatMap((one) => one.parts)) {
    if (part.type === 'image') {
      images += 1
      bytes += part.source.data.length
    } else {
      chars += part.text.length
      bytes += part.text.length
    }
  }
  return { tokens: chars / CHARS_PER_TOKEN + images * IMAGE_TOKENS, bytes }
}

export function fitting(turns: Turn[], context: number): { turns: Turn[]; trimmed: boolean } {
  const sizes = turns.map(sizeOf)
  let tokens = sizes.reduce((sum, size) => sum + size.tokens, 0)
  let bytes = sizes.reduce((sum, size) => sum + size.bytes, 0)
  let first = 0
  while (first < turns.length - 1 && (tokens > context * FULL_SHARE || bytes > MODEL_BODY_MAX_BYTES * BODY_SHARE)) {
    tokens -= sizes[first]?.tokens ?? 0
    bytes -= sizes[first]?.bytes ?? 0
    first += 1
  }
  return { turns: turns.slice(first), trimmed: first > 0 }
}

function sent(part: Part): Record<string, unknown> {
  return part.type === 'text' ? part : { type: 'image', source: part.source }
}

export function requestMessages(turns: Turn[]): Record<string, unknown>[] {
  return turns.flatMap((turn) => {
    const asked = { role: 'user', content: turn.said.flatMap((one) => one.parts).map(sent) }
    return turn.answer === undefined ? [asked] : [asked, { role: 'assistant', content: turn.answer }]
  })
}

function written(turn: Turn): string[] {
  const asked = turn.said.flatMap((one) => one.parts).map((part) => (part.type === 'text' ? part.text : `[image: ${part.name}]`))
  const user = `## User\n\n${asked.join('\n\n')}\n`
  return turn.answer === undefined ? [user] : [user, `## Assistant\n\n${turn.answer}\n`]
}

export function historyFile(turns: Turn[]): Uint8Array {
  const sections = turns.flatMap(written)
  for (;;) {
    const bytes = new TextEncoder().encode(sections.join('\n'))
    if (bytes.byteLength <= FILE_PUT_MAX_BYTES || sections.length <= 1) return bytes
    sections.shift()
  }
}
