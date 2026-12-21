import { closeSync, openSync, readdirSync, readSync, statSync, type Dirent } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { ConnectionKind } from '@scherff/protocol'
import { isObject, parseObject } from '../transcript/json'
import type { ModelPrice, PriceList } from './price-list'

export interface SessionCost {
  usd?: number
  tokens: number
}

export type ChunkReader = (path: string, from: number, length: number) => Buffer

interface Message {
  at: number
  model: string
  input: number
  output: number
  cacheRead: number
  write5m: number
  write1h: number
}

interface FileState {
  offset: number
  ino: number
  messages: Map<string, Message>
}

const CHUNK_BYTES = 1_048_576
const MILLION = 1_000_000
const DEFAULT_KIND: ConnectionKind = 'anthropic'

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

export const readChunk: ChunkReader = (path, from, length) => {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const got = readSync(fd, buffer, 0, length, from)
    return buffer.subarray(0, got)
  } finally {
    closeSync(fd)
  }
}

function subagentFiles(dir: string): string[] {
  let entries: Dirent[]
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((e) => (e.isDirectory() ? subagentFiles(join(dir, e.name)) : e.name.endsWith('.jsonl') ? [join(dir, e.name)] : []))
}

function messageOf(line: string, fallbackId: string): [string, Message] | undefined {
  if (!line.includes('"usage"')) return undefined
  const obj = parseObject(line)
  if (obj?.type !== 'assistant' || !isObject(obj.message) || !isObject(obj.message.usage)) return undefined
  const { usage } = obj.message
  const created = count(usage.cache_creation_input_tokens)
  const write1h = isObject(usage.cache_creation) ? Math.min(count(usage.cache_creation.ephemeral_1h_input_tokens), created) : 0
  const message: Message = {
    at: typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : Number.NaN,
    model: typeof obj.message.model === 'string' ? obj.message.model : '',
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    write5m: created - write1h,
    write1h,
  }
  if (message.input + message.output + message.cacheRead + created === 0) return undefined
  return [typeof obj.message.id === 'string' ? obj.message.id : fallbackId, message]
}

export class TranscriptCost {
  private readonly sessions = new Map<string, Map<string, FileState>>()

  constructor(
    private readonly prices: Pick<PriceList, 'priceOf'>,
    private readonly reader: ChunkReader = readChunk,
  ) {}

  read(transcriptPath: string, since: number, kind: ConnectionKind = DEFAULT_KIND): SessionCost | undefined {
    const files = this.sessions.get(transcriptPath) ?? new Map<string, FileState>()
    this.sessions.set(transcriptPath, files)
    const subdir = join(dirname(transcriptPath), basename(transcriptPath, '.jsonl'), 'subagents')
    const present = new Set([transcriptPath, ...subagentFiles(subdir)])
    for (const path of [...files.keys()]) if (!present.has(path)) files.delete(path)
    for (const path of present) this.advance(files, path)
    return this.total(files, since, kind)
  }

  private advance(files: Map<string, FileState>, path: string): void {
    let size: number
    let ino: number
    try {
      const st = statSync(path)
      size = st.size
      ino = st.ino
    } catch {
      files.delete(path)
      return
    }
    let state = files.get(path)
    if (state === undefined || size < state.offset || ino !== state.ino) {
      state = { offset: 0, ino, messages: new Map() }
      files.set(path, state)
    }
    let carry = Buffer.alloc(0)
    let position = state.offset
    while (position < size) {
      let chunk: Buffer
      try {
        chunk = this.reader(path, position, Math.min(CHUNK_BYTES, size - position))
      } catch {
        return
      }
      if (chunk.length === 0) return
      position += chunk.length
      const data = Buffer.concat([carry, chunk])
      const end = data.lastIndexOf(0x0a)
      if (end < 0) {
        carry = data
        continue
      }
      this.absorb(state, data.subarray(0, end).toString('utf8'))
      state.offset = position - (data.length - end - 1)
      carry = data.subarray(end + 1)
    }
  }

  private absorb(state: FileState, text: string): void {
    let at = state.offset
    for (const line of text.split('\n')) {
      const found = messageOf(line, `@${String(at)}`)
      at += Buffer.byteLength(line) + 1
      if (found) state.messages.set(found[0], found[1])
    }
  }

  private total(files: Map<string, FileState>, since: number, kind: ConnectionKind): SessionCost | undefined {
    let tokens = 0
    let usd: number | undefined = 0
    let counted = false
    for (const state of files.values()) {
      for (const m of state.messages.values()) {
        if (m.at < since) continue
        counted = true
        tokens += m.input + m.output + m.cacheRead + m.write5m + m.write1h
        const price: ModelPrice | undefined = usd === undefined ? undefined : this.prices.priceOf(kind, m.model)
        usd = price === undefined || usd === undefined ? undefined : usd + this.dollars(m, price)
      }
    }
    if (!counted) return undefined
    return usd === undefined ? { tokens } : { usd, tokens }
  }

  private dollars(m: Message, price: ModelPrice): number {
    const context = m.input + m.cacheRead + m.write5m + m.write1h
    let p: { input: number; output: number; cacheRead: number; cacheWrite: number } = price
    let top = -1
    for (const tier of price.tiers) {
      if (context > tier.above && tier.above > top) {
        p = tier
        top = tier.above
      }
    }
    return (m.input * p.input + m.output * p.output + m.cacheRead * p.cacheRead + m.write5m * p.cacheWrite + m.write1h * p.input * 2) / MILLION
  }
}
