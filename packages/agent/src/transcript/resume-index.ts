import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { PastSession } from '@scherff/protocol'
import { isObject, parseObject } from './json'
import { readTailText, tailLines } from './tail'
import { readCompleteLines } from './lines'

const TURN_WINDOW_BYTES = 1024 * 1024
const TITLE_LIMIT = 50
const HEAD_BYTES = 65536
const CONVERSATION_TITLE_LIMIT = 40
const TAIL_BYTES = 262144
const CHUNK_BYTES = 1048576
const CHANNEL_WRAPPER = /^<channel\b[^>]*>([\s\S]*?)<\/channel>/
const FORK_TITLE = /^Branched session\b/
const FORK_PARENT = /"forkedFrom":\{"sessionId":"([^"]+)"/
const MAX_FORK_DEPTH = 8
const NOISE_PREFIXES = ['<command-', '<local-command-']

export const encodeCwd = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-')

function firstText(content: unknown): string | undefined {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  for (const block of content as unknown[]) {
    if (isObject(block) && block.type === 'text' && typeof block.text === 'string') return block.text
  }
  return undefined
}

function promptText(line: string): string | undefined {
  const obj = parseObject(line)
  if (obj?.type !== 'user' || obj.isSidechain === true || obj.isMeta === true || !isObject(obj.message)) return undefined
  const text = firstText(obj.message.content)?.trim()
  if (!text || NOISE_PREFIXES.some((prefix) => text.startsWith(prefix))) return undefined
  return text
}

export function cleanPrompt(text: string): string {
  const inner = CHANNEL_WRAPPER.exec(text.trim())?.[1] ?? text
  return inner.replace(/\s+/g, ' ').trim()
}

export function conversationTitle(text: string): string | undefined {
  const clean = cleanPrompt(text)
  if (!clean) return undefined
  const chars = Array.from(clean)
  return chars.length > CONVERSATION_TITLE_LIMIT ? `${chars.slice(0, CONVERSATION_TITLE_LIMIT).join('')}…` : clean
}

function firstPrompt(file: string): string | undefined {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(HEAD_BYTES)
    const n = readSync(fd, buf, 0, HEAD_BYTES, 0)
    const lines = buf.subarray(0, n).toString('utf8').split('\n')
    if (n === HEAD_BYTES) lines.pop()
    for (const line of lines) {
      const text = promptText(line)
      if (text) return text
    }
    return undefined
  } finally {
    closeSync(fd)
  }
}

export function firstPromptTitle(path: string): string | undefined {
  try {
    const prompt = firstPrompt(path)
    return prompt === undefined ? undefined : conversationTitle(prompt)
  } catch {
    return undefined
  }
}

interface TitleHits {
  custom?: string | undefined
  ai?: string | undefined
}

const squash = (value: unknown): string | undefined => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() || undefined : undefined)

function titleLine(line: string, hits: TitleHits): void {
  if (!line.includes('"custom-title"') && !line.includes('"ai-title"')) return
  const obj = parseObject(line)
  if (obj?.type === 'custom-title') hits.custom = squash(obj.customTitle) ?? hits.custom
  else if (obj?.type === 'ai-title') hits.ai = squash(obj.aiTitle) ?? hits.ai
}

const best = (hits: TitleHits): string | undefined => hits.custom ?? hits.ai

function tailTitle(fd: number, size: number): string | undefined {
  const hits: TitleHits = {}
  for (const line of tailLines(readTailText(fd, size, TAIL_BYTES))) titleLine(line, hits)
  return best(hits)
}

function scanTitle(fd: number): string | undefined {
  const hits: TitleHits = {}
  const buf = Buffer.alloc(CHUNK_BYTES)
  let rest = Buffer.alloc(0)
  let pos = 0
  for (;;) {
    const n = readSync(fd, buf, 0, CHUNK_BYTES, pos)
    if (n <= 0) break
    pos += n
    const data = Buffer.concat([rest, buf.subarray(0, n)])
    let from = 0
    for (let nl = data.indexOf(10, from); nl >= 0; nl = data.indexOf(10, from)) {
      titleLine(data.subarray(from, nl).toString('utf8'), hits)
      from = nl + 1
    }
    rest = Buffer.from(data.subarray(from))
  }
  titleLine(rest.toString('utf8'), hits)
  return best(hits)
}

function forkParent(path: string): string | undefined {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return undefined
  }
  try {
    const buf = Buffer.alloc(HEAD_BYTES)
    const n = readSync(fd, buf, 0, HEAD_BYTES, 0)
    const id = FORK_PARENT.exec(buf.subarray(0, n).toString('utf8'))?.[1]
    return id === undefined || !/^[\w-]+$/.test(id) ? undefined : join(dirname(path), `${id}.jsonl`)
  } catch {
    return undefined
  } finally {
    closeSync(fd)
  }
}

function ownTitle(path: string, fullScans: Map<string, string | null>): string | undefined {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return undefined
  }
  try {
    const size = fstatSync(fd).size
    const tail = tailTitle(fd, size)
    if (tail !== undefined || size <= TAIL_BYTES) return tail
    if (fullScans.has(path)) return fullScans.get(path) ?? undefined
    const found = scanTitle(fd)
    fullScans.set(path, found ?? null)
    return found
  } catch {
    return undefined
  } finally {
    closeSync(fd)
  }
}

function resolveFork(path: string, title: string | undefined, own: (path: string) => string | undefined, depth: number): string | undefined {
  if (title === undefined || !FORK_TITLE.test(title) || depth >= MAX_FORK_DEPTH) return title
  const parent = forkParent(path)
  if (parent === undefined || parent === path) return title
  return resolveFork(parent, own(parent), own, depth + 1) ?? title
}

export function transcriptTitle(path: string, fullScans: Map<string, string | null>): string | undefined {
  const own = (file: string) => ownTitle(file, fullScans)
  return resolveFork(path, own(path), own, 0)
}

function tailOnlyTitle(path: string): string | undefined {
  try {
    const fd = openSync(path, 'r')
    try {
      return tailTitle(fd, fstatSync(fd).size)
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

export function tailTranscriptTitle(path: string): string | undefined {
  return resolveFork(path, tailOnlyTitle(path), tailOnlyTitle, 0)
}

export function hasConversation(path: string, fullScans: Map<string, string | null>): boolean {
  return firstPromptTitle(path) !== undefined || transcriptTitle(path, fullScans) !== undefined
}

export function hasTurn(path: string): boolean {
  let offset = 0
  for (;;) {
    const { lines, next } = readCompleteLines(path, offset, TURN_WINDOW_BYTES)
    if (lines.some((line) => line.includes('"type":"user"') && parseObject(line)?.type === 'user')) return true
    if (next <= offset) return false
    offset = next
  }
}

interface Stamped {
  name: string
  file: string
  mtime: number
}

function stampedFiles(dir: string): Stamped[] {
  let names: string[]
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.jsonl'))
  } catch {
    return []
  }
  const stamped: Stamped[] = []
  for (const name of names) {
    const file = join(dir, name)
    try {
      stamped.push({ name, file, mtime: statSync(file).mtimeMs })
    } catch {
      continue
    }
  }
  return stamped
}

export function listPastSessions(projectsDir: string, cwd: string, limit = 8): PastSession[] {
  const stamped = stampedFiles(join(projectsDir, encodeCwd(cwd)))
  const found: PastSession[] = []
  for (const { name, file, mtime } of stamped.sort((a, b) => b.mtime - a.mtime).slice(0, limit)) {
    try {
      const sessionId = name.slice(0, -'.jsonl'.length)
      const title = tailTranscriptTitle(file) ?? cleanPrompt(firstPrompt(file) ?? sessionId.slice(0, 8))
      found.push({ sessionId, cwd, title: Array.from(title).slice(0, TITLE_LIMIT).join(''), mtime })
    } catch {
      continue
    }
  }
  return found
}
