import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs'

export type ReadBytes = (path: string, offset: number, length: number) => Uint8Array

export interface ReadLimits {
  chunkBytes: number
  budgetBytes: number
  final?: boolean
  outOfTime?: () => boolean
}

export interface LinesRead {
  lines: string[]
  ends: number[]
  offset: number
}

export interface FileStat {
  size: number
  mtimeMs: number
  isFile: boolean
}

const NEWLINE = 0x0a
const RETURN = 0x0d
const CONTINUATION_MASK = 0xc0
const CONTINUATION = 0x80
const SEQUENCE_LEAD_MIN = 0xc0
const THREE_BYTE_LEAD = 0xe0
const FOUR_BYTE_LEAD = 0xf0
const UTF8_MAX_BACKTRACK = 3

const empty = new Uint8Array(0)

export function fileBytes(path: string, offset: number, length: number): Uint8Array {
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch {
    return empty
  }
  try {
    if (!fstatSync(fd).isFile()) return empty
    const buffer = Buffer.alloc(length)
    const read = readSync(fd, buffer, 0, length, offset)
    return buffer.subarray(0, read)
  } catch {
    return empty
  } finally {
    closeSync(fd)
  }
}

export function fileStat(path: string): FileStat | undefined {
  try {
    const s = statSync(path)
    return { size: s.size, mtimeMs: s.mtimeMs, isFile: s.isFile() }
  } catch {
    return undefined
  }
}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

function lastBreak(bytes: Uint8Array): number {
  return Math.max(bytes.lastIndexOf(NEWLINE), bytes.lastIndexOf(RETURN))
}

function wholeCharacters(bytes: Uint8Array): number {
  for (let back = 1; back <= UTF8_MAX_BACKTRACK && back <= bytes.length; back += 1) {
    const byte = bytes[bytes.length - back] ?? 0
    if ((byte & CONTINUATION_MASK) === CONTINUATION) continue
    if (byte < SEQUENCE_LEAD_MIN) return bytes.length
    const need = byte >= FOUR_BYTE_LEAD ? 4 : byte >= THREE_BYTE_LEAD ? 3 : 2
    return need > back ? bytes.length - back : bytes.length
  }
  return bytes.length
}

function collect(
  decoder: TextDecoder,
  bytes: Uint8Array,
  base: number,
  out: { lines: string[]; ends: number[] },
  outOfTime: (() => boolean) | undefined,
): number {
  let start = 0
  const push = (end: number, next: number): boolean => {
    if (out.lines.length > 0 && outOfTime?.() === true) return false
    out.lines.push(decoder.decode(bytes.subarray(start, end)))
    out.ends.push(base + next)
    return true
  }
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i]
    if (byte !== NEWLINE && byte !== RETURN) continue
    if (i > start && !push(i, i + 1)) return start
    start = i + 1
  }
  if (start < bytes.length && !push(bytes.length, bytes.length)) return start
  return bytes.length
}

export function readNewLines(read: ReadBytes, path: string, from: number, limits: ReadLimits): LinesRead {
  const decoder = new TextDecoder()
  const found = { lines: [] as string[], ends: [] as number[] }
  let offset = from
  let pending: Uint8Array = empty
  let spent = 0
  let reachedEnd = false
  let stopped = false
  while (spent < limits.budgetBytes && !stopped) {
    const chunk = read(path, offset + pending.length, limits.chunkBytes)
    if (chunk.length === 0) {
      reachedEnd = true
      break
    }
    spent += chunk.length
    pending = join(pending, chunk)
    const end = lastBreak(pending)
    const take = end >= 0 ? end + 1 : pending.length >= limits.budgetBytes ? wholeCharacters(pending) : 0
    if (take > 0) {
      const used = collect(decoder, pending.subarray(0, take), offset, found, limits.outOfTime)
      offset += used
      pending = pending.subarray(used)
      stopped = used < take
    }
    if (chunk.length < limits.chunkBytes) {
      reachedEnd = true
      break
    }
  }
  if (limits.final === true && reachedEnd && !stopped && pending.length > 0) offset += collect(decoder, pending, offset, found, limits.outOfTime)
  return { ...found, offset }
}
