import { describe, expect, test } from 'bun:test'
import { MAX_FRAME_BYTES, MAX_HELLO_SESSIONS, MAX_MIRROR_EVENTS, MAX_TRANSCRIPT_LINES, type HookEvent, type MirrorEvent } from '@scherff/protocol'
import { MAX_BATCH_BYTES, chunkItems, fitHook, helloSessions, omittedLine, truncate } from '../src/index'
import { first, frameBytes, hook, ofType, session, setup, tick } from './support/core'

describe('fitting text into a frame', () => {
  test('truncate cuts to the largest prefix within the byte budget without splitting characters', () => {
    expect(truncate('abc', 10)).toBe('abc')
    const t = truncate('ğ'.repeat(100), 50)
    expect(t.endsWith('…')).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(t.slice(0, -1)))).toBeLessThanOrEqual(50)
    expect(t.length - 1).toBe(24)
    const emoji = truncate('😀'.repeat(20), 11)
    expect(emoji.slice(0, -1)).toBe('😀😀')
    expect(truncate('😀'.repeat(20), 9).slice(0, -1)).toBe('😀')
  })

  test('hello keeps connected sessions first and stays within the session cap', () => {
    const many = Array.from({ length: MAX_HELLO_SESSIONS + 20 }, (_, i) =>
      session({ tag: `t${String(i)}`, connected: i === 3, status: i === 3 ? 'idle' : 'ended', lastSeen: i }),
    )
    const out = helloSessions(many)
    expect(out).toHaveLength(MAX_HELLO_SESSIONS)
    expect(out[0]?.tag).toBe('t3')
    expect(out[1]?.tag).toBe(`t${String(MAX_HELLO_SESSIONS + 19)}`)
  })

  test('small extra hook fields are kept', () => {
    const ev = { ...hook(), tool_response: { ok: true } } as HookEvent
    expect(fitHook(ev, MAX_BATCH_BYTES)).toBe(ev)
  })

  test('chunkItems keeps each chunk within the byte budget including the envelope', () => {
    const items = Array.from({ length: 10 }, () => 'x'.repeat(8))
    const chunks = chunkItems(items, 100, 40, 10)
    for (const c of chunks) expect(10 + Buffer.byteLength(JSON.stringify(c)) - 2).toBeLessThanOrEqual(40)
    expect(chunks.flat()).toEqual(items)
  })

  test('an omitted placeholder names the raw byte size of the line', () => {
    expect(omittedLine('ğ')).toBe('{"type":"scherff-omitted","bytes":2}')
  })
})

describe('batching', () => {
  test('mirror events split by count cap', async () => {
    const { core, received } = setup()
    const events: MirrorEvent[] = Array.from({ length: MAX_MIRROR_EVENTS * 2 + 3 }, (_, i) => ({ kind: 'text', text: `e${String(i)}` }))
    core.onMirror('tag-1', events)
    await tick()
    const frames = ofType(received, 'mirror')
    expect(frames.map((f) => f.events.length)).toEqual([MAX_MIRROR_EVENTS, MAX_MIRROR_EVENTS, 3])
    expect(frames.flatMap((f) => f.events)).toEqual(events)
  })

  test('mirror events split by the serialized byte budget', async () => {
    const { core, received } = setup()
    const big = 'ğ'.repeat(100 * 1024)
    const events: MirrorEvent[] = Array.from({ length: 12 }, (_, i) => ({
      kind: 'tool_result',
      id: `t${String(i)}`,
      tool: 'Bash',
      output: big,
      isError: false,
    }))
    core.onMirror('tag-1', events)
    await tick()
    expect(received.length).toBeGreaterThan(1)
    for (const f of received) expect(frameBytes(f)).toBeLessThanOrEqual(MAX_BATCH_BYTES)
    expect(ofType(received, 'mirror').flatMap((f) => f.events)).toEqual(events)
  })

  test('a single mirror event over the budget is truncated, not dropped', async () => {
    const { core, received } = setup()
    core.onMirror('tag-1', [
      { kind: 'text', text: 'a' },
      { kind: 'text', text: 'z'.repeat(MAX_FRAME_BYTES * 2) },
    ])
    await tick()
    const events = ofType(received, 'mirror').flatMap((f) => f.events)
    expect(events).toHaveLength(2)
    const second = events[1]
    expect(second?.kind === 'text' && second.text.endsWith('…')).toBe(true)
    expect(second?.kind === 'text' && second.text.startsWith('zzzz')).toBe(true)
    for (const f of received) expect(frameBytes(f)).toBeLessThanOrEqual(MAX_BATCH_BYTES)
  })

  test('transcript lines split by count and bytes with running byte offsets', async () => {
    const { core, received } = setup()
    const small = Array.from({ length: MAX_TRANSCRIPT_LINES + 5 }, (_, i) => JSON.stringify({ n: i, s: 'ğ' }))
    const large = Array.from({ length: 6 }, (_, i) => JSON.stringify({ n: i, pad: 'p'.repeat(300 * 1024) }))
    const all = [...small, ...large]
    core.onTranscriptLines('sid-1', 10, all)
    await tick()
    const frames = ofType(received, 'transcriptAppend')
    for (const f of frames) {
      expect(f.lines.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_LINES)
      expect(frameBytes(f)).toBeLessThanOrEqual(MAX_BATCH_BYTES)
    }
    expect(frames[0]?.lines).toHaveLength(MAX_TRANSCRIPT_LINES)
    let at = 10
    for (const f of frames) {
      expect(f.offset).toBe(at)
      at += f.lines.reduce((sum, l) => sum + Buffer.byteLength(l) + 1, 0)
    }
    expect(at).toBe(10 + Buffer.byteLength(all.join('\n') + '\n'))
    expect(frames.flatMap((f) => f.lines)).toEqual(all)
  })

  test('an omitted placeholder advances the offset by the raw bytes of the original line', async () => {
    const { core, received } = setup()
    const huge = JSON.stringify({ image: 'ü'.repeat(MAX_BATCH_BYTES) })
    core.onTranscriptLines('sid-1', 0, [huge, '{"b":2}'])
    await tick()
    const frames = ofType(received, 'transcriptAppend')
    const offsets = frames.map((f) => f.offset)
    if (frames.length === 2) expect(offsets).toEqual([0, Buffer.byteLength(huge) + 1])
    else expect(offsets).toEqual([0])
    expect(frames.flatMap((f) => f.lines)[0]).toBe(JSON.stringify({ type: 'scherff-omitted', bytes: Buffer.byteLength(huge) }))
  })

  test('a single transcript line over the budget becomes an omitted placeholder', async () => {
    const { core, received } = setup()
    const huge = JSON.stringify({ image: 'b'.repeat(MAX_BATCH_BYTES) })
    core.onTranscriptLines('sid-1', 0, ['{"a":1}', huge, '{"b":2}'])
    await tick()
    const lines = ofType(received, 'transcriptAppend').flatMap((f) => f.lines)
    expect(lines).toEqual(['{"a":1}', JSON.stringify({ type: 'scherff-omitted', bytes: Buffer.byteLength(huge) }), '{"b":2}'])
  })

  test('a reset with no lines still reaches the hub', async () => {
    const { core, received } = setup()
    expect(core.onTranscriptLines('sid-1', 0, [], true)).toBe(true)
    await tick()
    expect(first(received, 'transcriptAppend')).toMatchObject({ sessionId: 'sid-1', offset: 0, lines: [], reset: true })
  })

  test('nothing is sent while disconnected', async () => {
    const { core, pair, received } = setup()
    pair.agent.close()
    core.onMirror('tag-1', [{ kind: 'text', text: 'x' }])
    expect(core.onTranscriptLines('sid-1', 0, ['x'])).toBe(false)
    core.onBridgeChange(session())
    await tick()
    expect(received).toEqual([])
  })
})
