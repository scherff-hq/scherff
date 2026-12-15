import { readSync } from 'node:fs'

export interface TailText {
  text: string
  truncated: boolean
}

export function readTailText(fd: number, size: number, bytes: number): TailText {
  const start = Math.max(0, size - bytes)
  const buf = Buffer.alloc(size - start)
  const n = readSync(fd, buf, 0, buf.length, start)
  return { text: buf.subarray(0, n).toString('utf8'), truncated: start > 0 }
}

export function tailLines(tail: TailText): string[] {
  const lines = tail.text.split('\n')
  if (tail.truncated) lines.shift()
  return lines
}
