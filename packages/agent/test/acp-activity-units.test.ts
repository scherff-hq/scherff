import { describe, expect, test } from 'bun:test'
import type { AgentToHub } from '@scherff/protocol'
import { ActivityLog } from '../src/acp/activity-log'
import { ActivityStreams } from '../src/acp/activity-streams'
import { ActivityWriter, OUTPUT_MAX_LINES } from '../src/acp/activity-writer'
import { Sanitizer, clean } from '../src/acp/sanitize'
import { TERM_BATCH_BYTES, TERM_FLUSH_MS } from '../src/tmux/term-stream'
import { TimerClock } from './support/timer-clock'

const withoutStyles = (text: string): string => text.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')

describe('sanitizer', () => {
  test('drops escape sequences, controls and direction overrides but keeps text and newlines', () => {
    expect(clean('a\x1b[31mb\x1b[0m\x1b]8;;http://x\x07c\x1bPdcs\x1b\\d\x1b(0e\x1b=f')).toBe('abcdef')
    expect(clean('x\r\ny\tz\x07\x00\x7f\u0085‮!')).toBe('x\ny    z!')
    expect(clean('\u009b2Jok\u009dtitle\u009cdone')).toBe('okdone')
  })

  test('a sequence split across chunks is still removed', () => {
    const s = new Sanitizer()
    expect(['a\x1b', '[3', '1mb\x1b]0;ti', 'tle\x07c'].map((p) => s.push(p)).join('')).toBe('abc')
  })

  test('an unterminated string sequence ends at the line break', () => {
    expect(clean('a\x1b]0;never closed\nnext line')).toBe('a\nnext line')
  })
})

describe('writer and log', () => {
  test('long tool output is cut with a count of the hidden lines', () => {
    const log = new ActivityLog()
    const writer = new ActivityWriter(log)
    const output = Array.from({ length: OUTPUT_MAX_LINES + 7 }, (_, i) => `row${String(i)}`).join('\n')
    writer.toolCall({ id: 't', title: 'Cat', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: output } }] })
    const text = log.snapshot()
    expect(text).toContain(`row${String(OUTPUT_MAX_LINES - 1)}`)
    expect(text).not.toContain(`row${String(OUTPUT_MAX_LINES)}\r`)
    expect(text).toContain('7 more lines')
  })

  test('the log keeps only the recent text, starting at a line boundary', () => {
    const log = new ActivityLog(100)
    for (let i = 0; i < 100; i++) log.append(`line${String(i).padStart(3, '0')}\r\n`)
    const text = log.snapshot()
    expect(text.length).toBeLessThan(260)
    expect(text).toContain('line099')
    expect(text).not.toContain('line000')
    expect(text.startsWith('\x1b[2m…')).toBe(true)
    expect(/\r\nline\d{3}\r\n/.test(text)).toBe(true)
  })

  test('diffs show the path and the new text and a failed status is marked', () => {
    const log = new ActivityLog()
    const writer = new ActivityWriter(log)
    writer.toolCall({ id: 'd', title: 'Edit', content: [{ type: 'diff', path: '/a/b.ts', newText: 'const x = 1' }] })
    writer.toolUpdate({ id: 'd', status: 'failed' })
    const text = withoutStyles(log.snapshot())
    expect(text).toContain('/a/b.ts')
    expect(text).toContain('const x = 1')
    expect(text).toContain('✗ failed')
  })
})

describe('activity streams', () => {
  const setup = (maxStreams?: number) => {
    const log = new ActivityLog()
    const sent: AgentToHub[] = []
    const clock = new TimerClock()
    const streams = new ActivityStreams({
      source: { activityOf: (tag) => (tag === 'g' ? log : undefined) },
      send: (m) => (sent.push(m), true),
      clock,
      ...(maxStreams === undefined ? {} : { maxStreams }),
    })
    return { log, sent, clock, streams }
  }

  test('batches appends into one message per flush window and splits oversized batches', async () => {
    const { log, sent, clock, streams } = setup()
    streams.open('g', 's1')
    log.append('a')
    log.append('b')
    expect(sent).toEqual([])
    await clock.advance(TERM_FLUSH_MS)
    expect(sent).toEqual([{ type: 'termData', streamId: 's1', data: 'ab' }])
    log.append('x'.repeat(TERM_BATCH_BYTES * 2 + 5))
    expect(sent.length).toBe(4)
    expect(sent.slice(1).map((m) => (m as { data: string }).data.length)).toEqual([TERM_BATCH_BYTES, TERM_BATCH_BYTES, 5])
  })

  test('ends the stream when the log ends, honours the stream limit and closes cleanly', () => {
    const { log, sent, streams } = setup(1)
    expect(streams.open('nope', 's0')).toBeUndefined()
    streams.open('g', 's1')
    expect(() => streams.open('g', 's2')).toThrow('too many streams')
    log.append('tail')
    log.end()
    expect(sent.map((m) => m.type)).toEqual(['termData', 'termEnd'])
    expect(streams.size).toBe(0)
    expect(streams.open('g', 's3')).toBeUndefined()
  })

  test('a closed stream receives nothing further', async () => {
    const { log, sent, clock, streams } = setup()
    streams.open('g', 's1')
    streams.close('s1')
    log.append('late')
    await clock.advance(TERM_FLUSH_MS * 2)
    expect(sent).toEqual([])
  })
})
