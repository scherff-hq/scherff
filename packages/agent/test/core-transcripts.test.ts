import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { isMainTranscript } from '../src/index'
import { command, dataOf, errorOf, hook, ofType, session, setup, ticks } from './support/core'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

const L1 = '{"n":1}'
const L2 = '{"n":2}'
const L3 = '{"n":3}'
const size = (...lines: string[]) => lines.reduce((sum, l) => sum + Buffer.byteLength(l) + 1, 0)

function transcript(...lines: string[]): string {
  const path = join(shortDir(), 'sid-1.jsonl')
  writeFileSync(path, lines.map((l) => `${l}\n`).join(''))
  return path
}

const stopHook = (path: string, over = {}) => hook({ hook_event_name: 'Stop', tool_name: undefined, tool_input: undefined, transcript_path: path, ...over })

describe('main transcript only', () => {
  test('only the file named after the session counts, never a subagent file', () => {
    expect(isMainTranscript('sid-1', '/p/proj/sid-1.jsonl')).toBe(true)
    expect(isMainTranscript('sid-1', '/p/proj/other.jsonl')).toBe(false)
    expect(isMainTranscript('sid-1', '/p/proj/sid-1/subagents/sid-1.jsonl')).toBe(false)
    expect(isMainTranscript('sid-1', 'C:\\p\\sid-1\\subagents\\agent-a.jsonl')).toBe(false)
  })

  test('a hook for a subagent transcript is never tracked or streamed', async () => {
    const dir = shortDir()
    mkdirSync(join(dir, 'sid-1', 'subagents'), { recursive: true })
    const sub = join(dir, 'sid-1', 'subagents', 'agent-a.jsonl')
    writeFileSync(sub, `${L1}\n`)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: sub })]
    await s.core.onHook(stopHook(sub))
    s.core.trackTranscript('sid-1', sub)
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend')).toEqual([])
    expect(s.core.transcriptOffset('sid-1')).toBeUndefined()
  })
})

describe('subagent events', () => {
  test('a subagent hook never streams the main transcript, neither on Stop nor on SessionEnd', async () => {
    const path = transcript(L1)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    appendFileSync(path, `${L2}\n`)
    await s.core.onHook(stopHook(path, { agent_id: 'sub-1' }))
    appendFileSync(path, `${L3}\n`)
    await s.core.onHook(stopHook(path, { agent_id: 'sub-1', hook_event_name: 'SessionEnd' }))
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend').flatMap((m) => m.lines)).toEqual([L1])
    expect(s.fakes.called('drain')).toEqual([])
    await s.core.onHook(stopHook(path))
    expect(ofType(s.received, 'transcriptAppend').flatMap((m) => m.lines)).toEqual([L1, L2, L3])
  })
})

describe('streaming from the hub offset', () => {
  test('the hub offset starts the stream and a Stop hook streams what was appended since', async () => {
    const path = transcript(L1, L2)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend')).toEqual([{ type: 'transcriptAppend', sessionId: 'sid-1', offset: 0, lines: [L1, L2] }])
    appendFileSync(path, `${L3}\n`)
    await s.core.onHook(stopHook(path))
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend').map((m) => [m.offset, m.lines])).toEqual([
      [0, [L1, L2]],
      [size(L1, L2), [L3]],
    ])
    expect(s.core.transcriptOffset('sid-1')).toBe(size(L1, L2, L3))
  })

  test('an offset in the middle of the file streams from there', async () => {
    const path = transcript(L1, L2, L3)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: size(L1) }] })
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend').map((m) => [m.offset, m.lines])).toEqual([[size(L1), [L2, L3]]])
  })

  test('the path is found through the injected resolver when the session has none', async () => {
    const path = transcript(L1)
    const asked: unknown[][] = []
    const s = setup({ transcriptPath: (id, cwd) => (asked.push([id, cwd]), path) })
    s.fakes.sessions = [session({ transcriptPath: undefined })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    expect(asked).toEqual([['sid-1', '/x/demo']])
    expect(ofType(s.received, 'transcriptAppend')).toHaveLength(1)
  })

  test('a session that is not known at all is looked up through its stored cwd', async () => {
    const asked: unknown[][] = []
    const s = setup({ transcriptPath: (id, cwd) => (asked.push([id, cwd]), undefined) })
    s.fakes.sessions = []
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-old', offset: 0 }] })
    await ticks(3)
    expect(asked).toEqual([['sid-old', '/x/old']])
    expect(ofType(s.received, 'transcriptAppend')).toEqual([])
  })

  test('a failing resolver or reader is reported and streams nothing', async () => {
    const errors: unknown[] = []
    const s = setup({
      transcriptPath: () => {
        throw new Error('no resolver')
      },
      readLines: () => {
        throw new Error('no reader')
      },
      onError: (e) => errors.push(e),
    })
    s.fakes.sessions = [session({ transcriptPath: '/p/sid-1.jsonl' })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    expect(errors).toHaveLength(1)
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-9', offset: 0 }] })
    await ticks(3)
    expect(errors).toHaveLength(2)
    expect(ofType(s.received, 'transcriptAppend')).toEqual([])
  })

  test('a truncated file sends a reset', async () => {
    const path = transcript(L1, L2)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: size(L1, L2) + 50 }] })
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend')[0]).toMatchObject({ reset: true, lines: [L1, L2] })
  })
})

describe('transcriptResend', () => {
  test('flushes everything up to the end of the file and answers the new offset', async () => {
    const path = transcript(L1, L2, L3)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    expect(dataOf(await command(s, 'transcriptResend', { sessionId: 'sid-1', fromOffset: size(L1) }))).toEqual({ offset: size(L1, L2, L3) })
    expect(ofType(s.received, 'transcriptAppend').flatMap((m) => m.lines)).toEqual([L2, L3])
  })

  test('an unknown transcript is refused and an unreadable one cannot be flushed', async () => {
    const path = transcript(L1)
    const s = setup({
      readLines: () => {
        throw new Error('disk gone')
      },
    })
    s.fakes.sessions = [session({ transcriptPath: path })]
    expect(errorOf(await command(s, 'transcriptResend', { sessionId: 'nope', fromOffset: 0 }))).toEqual({
      code: 'unknown_session',
      params: { session: 'nope' },
    })
    expect(errorOf(await command(s, 'transcriptResend', { sessionId: 'sid-1', fromOffset: 0 })).code).toBe('internal')
  })
})

describe('after the link drops', () => {
  test('a live transcript forgets its offset but stays known, an ended one is forgotten', async () => {
    const path = transcript(L1)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    expect(s.core.transcriptOffset('sid-1')).toBe(size(L1))
    s.pair.agent.close()
    expect(s.core.transcriptOffset('sid-1')).toBeUndefined()
    s.core.untrackTranscript('sid-1')
    expect(s.core.pumpTranscript('sid-1')).toBe(false)
  })

  test('a SessionEnd streams the last lines and then the transcript is left alone', async () => {
    const path = transcript(L1)
    const s = setup()
    s.fakes.sessions = [session({ transcriptPath: path })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: 0 }] })
    await ticks(3)
    appendFileSync(path, `${L2}\n`)
    await s.core.onHook(stopHook(path, { hook_event_name: 'SessionEnd' }))
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend').flatMap((m) => m.lines)).toEqual([L1, L2])
    appendFileSync(path, `${L3}\n`)
    s.core.pumpTranscripts()
    await ticks(3)
    expect(ofType(s.received, 'transcriptAppend').flatMap((m) => m.lines)).toEqual([L1, L2])
    expect(s.core.transcriptOffset('sid-1')).toBe(size(L1, L2))
  })
})

describe('cost after the turn ended', () => {
  const run = async (status: 'idle' | 'busy', changed: boolean) => {
    const path = transcript(L1)
    const asked: string[] = []
    const s = setup({
      refreshCost: (tag) => {
        asked.push(tag)
        return changed
      },
    })
    s.fakes.sessions = [session({ transcriptPath: path, status, cost: { usd: 0.5, tokens: 10 } })]
    s.hub.send({ type: 'transcriptOffsets', offsets: [{ sessionId: 'sid-1', offset: size(L1) }] })
    await ticks(3)
    appendFileSync(path, `${L2}\n`)
    s.core.pumpTranscripts()
    s.core.pumpTranscripts()
    await ticks(3)
    return { asked, events: ofType(s.received, 'sessionEvent').map((m) => m.event) }
  }

  test('a late transcript line reports the new cost once', async () => {
    const { asked, events } = await run('idle', true)
    expect(asked).toEqual(['tag-1'])
    expect(events).toMatchObject([{ kind: 'bridge', session: { tag: 'tag-1', cost: { usd: 0.5, tokens: 10 } } }])
  })

  test('an unchanged cost and a running turn report nothing', async () => {
    expect((await run('idle', false)).events).toEqual([])
    const busy = await run('busy', true)
    expect(busy.asked).toEqual([])
    expect(busy.events).toEqual([])
  })
})
