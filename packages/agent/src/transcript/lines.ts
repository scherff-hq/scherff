import { closeSync, openSync, readSync, statSync } from 'node:fs'

export interface LineRead {
  offset: number
  lines: string[]
  next: number
  reset: boolean
}

export const DEFAULT_LINE_WINDOW = 8 * 1024 * 1024
const PROBE_BYTES = 64 * 1024

function readAt(path: string, buf: Buffer, position: number): number {
  const fd = openSync(path, 'r')
  try {
    return readSync(fd, buf, 0, buf.length, position)
  } finally {
    closeSync(fd)
  }
}

function findLineEnd(path: string, from: number): number | undefined {
  const probe = Buffer.alloc(PROBE_BYTES)
  let end = from
  for (;;) {
    const got = readAt(path, probe, end)
    if (got <= 0) return undefined
    const i = probe.subarray(0, got).indexOf(10)
    if (i !== -1) return end + i + 1
    end += got
  }
}

function oversizedLine(path: string, start: number, reset: boolean): LineRead {
  const end = findLineEnd(path, start)
  if (end === undefined) return { offset: start, lines: [], next: start, reset }
  const whole = Buffer.alloc(end - start - 1)
  readAt(path, whole, start)
  return { offset: start, lines: [whole.toString('utf8')], next: end, reset }
}

export function readCompleteLines(path: string, offset: number, maxBytes = DEFAULT_LINE_WINDOW): LineRead {
  let size: number
  try {
    size = statSync(path).size
  } catch {
    return { offset, lines: [], next: offset, reset: false }
  }
  const reset = size < offset
  const start = reset ? 0 : offset
  const length = Math.min(size - start, maxBytes)
  if (length <= 0) return { offset: start, lines: [], next: start, reset }
  const buf = Buffer.alloc(length)
  const n = readAt(path, buf, start)
  const data = buf.subarray(0, n)
  const lines: string[] = []
  let at = 0
  for (let nl = data.indexOf(10, at); nl !== -1; nl = data.indexOf(10, at)) {
    lines.push(data.subarray(at, nl).toString('utf8'))
    at = nl + 1
  }
  if (lines.length === 0 && n === maxBytes && n < size - start) return oversizedLine(path, start, reset)
  return { offset: start, lines, next: start + at, reset }
}
