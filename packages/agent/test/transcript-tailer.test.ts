import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MirrorEvent } from '@scherff/protocol'
import { readCompleteLines, TranscriptTailer } from '../src/index'

const fx = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8').trim()
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const POLL = 20
const SETTLE = 120

const dirs: string[] = []
const tempFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-tail-'))
  dirs.push(dir)
  return join(dir, 't.jsonl')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('TranscriptTailer', () => {
  test('emits only complete lines', async () => {
    const path = tempFile()
    writeFileSync(path, '')
    const got: MirrorEvent[][] = []
    const tailer = new TranscriptTailer(path, (events) => got.push(events), POLL)
    tailer.start(false)
    try {
      const line = fx('assistant-text.jsonl')
      appendFileSync(path, line.slice(0, 20))
      await sleep(SETTLE)
      expect(got.length).toBe(0)
      appendFileSync(path, `${line.slice(20)}\n`)
      await sleep(SETTLE)
      expect(got.length).toBe(1)
      expect(got[0]?.[0]).toEqual({ kind: 'text', text: 'Héllo **wörld** and `x < 1`' })
    } finally {
      tailer.stop()
    }
  })

  test('fromEnd skips existing content and maps tool ids across lines', async () => {
    const path = tempFile()
    writeFileSync(path, `${fx('assistant-text.jsonl')}\n`)
    const got: MirrorEvent[] = []
    const tailer = new TranscriptTailer(path, (events) => got.push(...events), POLL)
    tailer.start(true)
    try {
      appendFileSync(path, `${fx('assistant-multi.jsonl')}\n${fx('tool-result-str.jsonl')}\n`)
      await sleep(SETTLE)
      expect(got.map((e) => e.kind)).toEqual(['text', 'tool_call', 'tool_result'])
      expect((got[2] as { tool: string }).tool).toBe('Bash')
    } finally {
      tailer.stop()
    }
  })

  test('survives onEvents throwing', async () => {
    const path = tempFile()
    writeFileSync(path, '')
    let calls = 0
    const got: MirrorEvent[][] = []
    const tailer = new TranscriptTailer(
      path,
      (events) => {
        calls += 1
        if (calls === 1) throw new Error('boom')
        got.push(events)
      },
      POLL,
    )
    tailer.start(false)
    try {
      appendFileSync(path, `${fx('assistant-text.jsonl')}\n`)
      await sleep(SETTLE)
      appendFileSync(path, `${fx('assistant-text.jsonl')}\n`)
      await sleep(SETTLE)
      expect(calls).toBe(2)
      expect(got.length).toBe(1)
    } finally {
      tailer.stop()
    }
  })

  test('drain reads to EOF synchronously, keeps tool names and does not re-emit', async () => {
    const path = tempFile()
    writeFileSync(path, `${fx('assistant-text.jsonl')}\n`)
    const got: MirrorEvent[] = []
    const tailer = new TranscriptTailer(path, (events) => got.push(...events), POLL)
    tailer.start(true)
    try {
      appendFileSync(path, `${fx('assistant-multi.jsonl')}\n${fx('tool-result-str.jsonl')}\npartial`)
      const drained = tailer.drain()
      expect(drained.map((e) => e.kind)).toEqual(['text', 'tool_call', 'tool_result'])
      expect((drained[2] as { tool: string }).tool).toBe('Bash')
      expect(tailer.drain()).toEqual([])
      appendFileSync(path, '\n')
      expect(tailer.drain()).toEqual([])
      await sleep(SETTLE)
      expect(got).toEqual([])
    } finally {
      tailer.stop()
    }
  })

  test('a truncated file is read again from the start', () => {
    const path = tempFile()
    writeFileSync(path, `${fx('assistant-text.jsonl')}\n${fx('assistant-text.jsonl')}\n`)
    const tailer = new TranscriptTailer(path, () => undefined, POLL)
    tailer.start(true)
    try {
      writeFileSync(path, `${fx('assistant-text.jsonl')}\n`)
      expect(tailer.drain().map((e) => e.kind)).toEqual(['text'])
    } finally {
      tailer.stop()
    }
  })
})

describe('readCompleteLines', () => {
  test('returns complete lines with byte offsets and leaves a partial tail for later', () => {
    const path = tempFile()
    writeFileSync(path, '{"a":"ğ"}\n{"b":2}\n{"c":')
    const first = readCompleteLines(path, 0)
    expect(first).toEqual({ offset: 0, lines: ['{"a":"ğ"}', '{"b":2}'], next: Buffer.byteLength('{"a":"ğ"}\n{"b":2}\n'), reset: false })
    expect(readCompleteLines(path, first.next)).toEqual({ offset: first.next, lines: [], next: first.next, reset: false })
    appendFileSync(path, '3}\n')
    expect(readCompleteLines(path, first.next).lines).toEqual(['{"c":3}'])
  })

  test('a file smaller than the offset is read again from zero', () => {
    const path = tempFile()
    writeFileSync(path, '{"x":1}\n')
    expect(readCompleteLines(path, 500)).toEqual({ offset: 0, lines: ['{"x":1}'], next: 8, reset: true })
  })

  test('a single line longer than the read window is still returned whole', () => {
    const path = tempFile()
    const long = 'x'.repeat(300)
    writeFileSync(path, `${long}\n{"y":1}\n`)
    expect(readCompleteLines(path, 0, 100)).toEqual({ offset: 0, lines: [long], next: 301, reset: false })
    expect(readCompleteLines(path, 301, 100).lines).toEqual(['{"y":1}'])
  })

  test('a line longer than the window that has no newline yet is not returned', () => {
    const path = tempFile()
    writeFileSync(path, 'x'.repeat(300))
    expect(readCompleteLines(path, 0, 100)).toEqual({ offset: 0, lines: [], next: 0, reset: false })
  })

  test('a missing file yields nothing', () => {
    expect(readCompleteLines(join(tempFile(), 'none.jsonl'), 10)).toEqual({ offset: 10, lines: [], next: 10, reset: false })
  })
})
