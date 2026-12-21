import { afterAll, describe, expect, test } from 'bun:test'
import { nextTitle } from '@scherff/protocol'
import { instructionText, needsRollover, notePathFor } from '../src/index'
import { ofType, tick } from './support/core'
import { inbound, old, rollover, stop, waitPolls, withoutRollover, writeNote } from './support/rollover'
import { cleanupDirs } from './support/sessions'

afterAll(cleanupDirs)

describe('rollover helpers', () => {
  test('needsRollover at the threshold only', () => {
    const c = { thresholdTokens: 150_000, helloTimeoutMs: 1 }
    expect(needsRollover(150_000, c)).toBe(true)
    expect(needsRollover(149_999, c)).toBe(false)
    expect(needsRollover(undefined, c)).toBe(false)
  })

  test('the instruction names the note path and the handoff tool', () => {
    const text = instructionText('size', { kind: 'file', path: '/x/handoff/t.md' })
    expect(text).toContain('/x/handoff/t.md')
    expect(text).toContain('handoff')
    expect(notePathFor('/h', 't')).toBe('/h/handoff/t.md')
  })
})

describe('rollover instruction', () => {
  test('main Stop above threshold sends the instruction', async () => {
    const s = rollover()
    await s.core.onHook(stop())
    expect(inbound(s)).toEqual([['bridge', 'old', { type: 'inbound', text: instructionText('size', { kind: 'file', path: notePathFor(s.home, 'old') }) }]])
  })

  test('instructs a session tag at most once', async () => {
    const s = rollover()
    await s.core.onHook(stop())
    await s.core.onHook(stop())
    expect(inbound(s).length).toBe(1)
  })

  test('subagent Stop, below threshold and missing config send nothing', async () => {
    const a = rollover()
    await a.core.onHook(stop({ agent_id: 'sub-1' }))
    expect(inbound(a).length).toBe(0)
    const b = rollover({}, [old({ contextUsed: 10 })])
    await b.core.onHook(stop())
    expect(inbound(b).length).toBe(0)
    const c = withoutRollover()
    await c.core.onHook(stop())
    expect(inbound(c).length).toBe(0)
  })

  test('a failing bridge is reported and does not break the hook', async () => {
    const errors: unknown[] = []
    const s = rollover({
      onError: (e) => errors.push(e),
      sendToBridge: () => {
        throw new Error('socket gone')
      },
    })
    await s.core.onHook(stop())
    expect(errors).toHaveLength(1)
  })
})

describe('rollover capability', () => {
  test('Claude declares rollover only when the agent has a rollover config', () => {
    expect(rollover().core.hello().providers[0]?.capabilities.rollover).toBe(true)
    expect(withoutRollover().core.hello().providers[0]?.capabilities.rollover).toBe(false)
  })
})

describe('onHandoff', () => {
  test('a missing or empty note fails before launching', async () => {
    const s = rollover()
    expect(await s.core.onHandoff('old', notePathFor(s.home, 'old'))).toEqual({ ok: false, error: 'rollover_note_missing' })
    expect(await s.core.onHandoff('old', writeNote(s.home, '  \n'))).toEqual({ ok: false, error: 'rollover_note_empty' })
    expect(s.fakes.called('startNew')).toEqual([])
  })

  test('a note passed as text is delivered like a note file and an empty one is refused', async () => {
    const s = rollover()
    expect(await s.core.onHandoffNote('old', '  \n')).toEqual({ ok: false, error: 'rollover_note_empty' })
    expect(s.fakes.called('startNew')).toEqual([])
    const p = s.core.onHandoffNote('old', 'the typed note')
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2', sessionId: 'sid-new', contextUsed: undefined })]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(inbound(s, 'new')).toEqual([['bridge', 'new', { type: 'inbound', text: 'the typed note' }]])
  })

  test('without a rollover config or an unknown session nothing launches', async () => {
    const off = withoutRollover()
    expect(await off.core.onHandoff('old', writeNote(off.home, 'n'))).toEqual({ ok: false, error: 'rollover_not_configured' })
    const s = rollover()
    expect(await s.core.onHandoff('nope', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'unknown_session' })
    expect(s.fakes.called('startNew')).toEqual([])
  })

  test('the happy path launches, delivers the note text, closes the old one and tells the hub', async () => {
    const s = rollover()
    const p = s.core.onHandoff('old', writeNote(s.home, 'the note body'))
    await tick()
    expect(s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', nextTitle('demo', []), 'default']])
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2', sessionId: 'sid-new', contextUsed: undefined })]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(inbound(s, 'new')).toEqual([['bridge', 'new', { type: 'inbound', text: 'the note body' }]])
    expect(s.fakes.called('close')).toEqual([['close', 'old', '%3']])
    expect(ofType(s.received, 'rollover')).toEqual([{ type: 'rollover', tag: 'old', toTitle: 'demo 2', toTag: 'new', toProvider: 'claude', keep: false }])
  })

  test('rollover on an API account opens with the old session model and on a subscription account without one', async () => {
    const paid = rollover({}, [old({ account: 'api1', model: 'm1' })])
    paid.fakes.accounts = [...paid.fakes.accounts, { id: 'api1', isDefault: false, dir: '/acc/api1', label: 'Work key', api: { kind: 'anthropic' } }]
    const a = paid.core.onHandoff('old', writeNote(paid.home, 'n'))
    await tick()
    expect(paid.fakes.called('startNew')).toEqual([['startNew', '/x/demo', nextTitle('demo', []), 'api1', 'm1']])
    paid.fakes.sessions = [...paid.fakes.sessions, old({ tag: 'new', name: 'demo 2', sessionId: 'sid-new', contextUsed: undefined })]
    await waitPolls(paid, 1)
    await a
    const own = rollover({}, [old({ account: 'h2', model: 'm1' })])
    const b = own.core.onHandoff('old', writeNote(own.home, 'n'))
    await tick()
    expect(own.fakes.called('startNew')).toEqual([['startNew', '/x/demo', nextTitle('demo', []), 'h2']])
    own.fakes.sessions = [...own.fakes.sessions, old({ tag: 'new', name: 'demo 2', sessionId: 'sid-new', contextUsed: undefined })]
    await waitPolls(own, 1)
    await b
  })

  test('rollover on an API account whose model is unknown opens without a model', async () => {
    const s = rollover({}, [old({ account: 'api1' })])
    s.fakes.accounts = [...s.fakes.accounts, { id: 'api1', isDefault: false, dir: '/acc/api1', label: 'Work key', api: { kind: 'anthropic' } }]
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    expect(s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', nextTitle('demo', []), 'api1']])
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2', sessionId: 'sid-new', contextUsed: undefined })]
    await waitPolls(s, 1)
    await p
  })

  test('the base title prefers name, then transcript title, then conversation title, then cwd basename', async () => {
    const named = rollover({}, [old({ name: 'Plan 4', conversationTitle: 'ct' })])
    const a = named.core.onHandoff('old', writeNote(named.home, 'n'))
    await tick()
    expect(named.fakes.called('startNew')[0]?.[2]).toBe('Plan 5')
    await waitPolls(named, 11)
    await a
    const transcript = rollover({}, [old({ transcriptTitle: 'AI named', conversationTitle: 'ct' })])
    const t = transcript.core.onHandoff('old', writeNote(transcript.home, 'n'))
    await tick()
    expect(transcript.fakes.called('startNew')[0]?.[2]).toBe('AI named 2')
    await waitPolls(transcript, 11)
    await t
    const conv = rollover({}, [old({ conversationTitle: 'Fix bug' })])
    const b = conv.core.onHandoff('old', writeNote(conv.home, 'n'))
    await tick()
    expect(conv.fakes.called('startNew')[0]?.[2]).toBe('Fix bug 2')
    await waitPolls(conv, 11)
    await b
    const plain = rollover()
    const c = plain.core.onHandoff('old', writeNote(plain.home, 'n'))
    await tick()
    expect(plain.fakes.called('startNew')[0]?.[2]).toBe('demo 2')
    await waitPolls(plain, 11)
    await c
  })

  test('names of ended sessions count as taken', async () => {
    const ended = old({ tag: 'gone', name: 'demo 2', connected: false, status: 'ended' })
    const s = rollover({}, [old(), ended])
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    expect(s.fakes.called('startNew')[0]?.[2]).toBe('demo 3')
    await waitPolls(s, 11)
    await p
  })

  test('no hello in time errors, closes the launched session, keeps the old one and tells nobody', async () => {
    const s = rollover()
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await waitPolls(s, 11)
    expect(await p).toEqual({ ok: false, error: 'rollover_hello_timeout' })
    expect(s.fakes.called('close')).toEqual([['close', 'new', undefined]])
    expect(ofType(s.received, 'rollover')).toEqual([])
  })

  test('a second call while the first runs is refused and launches once', async () => {
    const s = rollover()
    const path = writeNote(s.home, 'n')
    const first = s.core.onHandoff('old', path)
    await tick()
    expect(await s.core.onHandoff('old', path)).toEqual({ ok: false, error: 'rollover_in_progress' })
    await waitPolls(s, 11)
    await first
    expect(s.fakes.called('startNew')).toHaveLength(1)
  })

  test('the lock is released after an error', async () => {
    const s = rollover()
    const path = writeNote(s.home, 'n')
    const p = s.core.onHandoff('old', path)
    await waitPolls(s, 11)
    await p
    const q = s.core.onHandoff('old', path)
    await waitPolls(s, 11)
    expect((await q).error).not.toBe('rollover_in_progress')
  })

  test('startNew throwing resolves with an error', async () => {
    const s = rollover({}, [old()], (x) => (x.fakes.failStart = true))
    expect(await s.core.onHandoff('old', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'internal' })
  })

  test('a failed rollover message does not change the result', async () => {
    const s = rollover()
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2' })]
    s.core.detach()
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
  })

  test('a new session the bridge cannot reach is reported and the old one stays', async () => {
    const s = rollover({}, [old()], (x) => (x.fakes.bridgeUp = false))
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2' })]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: false, error: 'session_not_connected' })
    expect(s.fakes.called('close').some((c) => c[1] === 'old')).toBe(false)
  })
})

describe('rollover review fixes', () => {
  test('a session whose handoff failed is not instructed again', async () => {
    const s = rollover()
    await s.core.onHook(stop())
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await waitPolls(s, 11)
    expect((await p).ok).toBe(false)
    await s.core.onHook(stop())
    expect(inbound(s, 'old')).toHaveLength(1)
  })

  test('a failed close still announced the rollover and then reports the close failure', async () => {
    const s = rollover({}, [old()], (x) => (x.fakes.closeOk = false))
    await s.core.onHook(stop())
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2' })]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2', error: 'close_failed' })
    expect(ofType(s.received, 'rollover')).toHaveLength(1)
    expect(ofType(s.received, 'rolloverFailed')).toEqual([{ type: 'rolloverFailed', tag: 'old', toProvider: 'claude', error: { code: 'close_failed' } }])
    await s.core.onHook(stop())
    expect(inbound(s, 'old')).toHaveLength(1)
  })

  test('the hub hears about the rollover before the old session is closed', async () => {
    const order: string[] = []
    const s = rollover()
    const send = s.pair.agent.send.bind(s.pair.agent)
    s.pair.agent.send = (m) => {
      order.push(m.type)
      return send(m)
    }
    s.fakes.onClose = () => order.push('close')
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2' })]
    await waitPolls(s, 1)
    await p
    expect(order.filter((x) => x === 'rollover' || x === 'close')).toEqual(['rollover', 'close'])
  })

  test('matches the new session by tag, not by name', async () => {
    const s = rollover()
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'other', name: 'demo 2' })]
    await waitPolls(s, 3)
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'something else' })]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(inbound(s, 'new')).toHaveLength(1)
    expect(inbound(s, 'other')).toEqual([])
  })

  test('rollover keeps the old account', async () => {
    const s = rollover({}, [old({ account: 'a' })])
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    expect(s.fakes.called('startNew')[0]?.[3]).toBe('a')
    await waitPolls(s, 11)
    await p
  })
})

describe('background agents block rollover', () => {
  const snap = (running: number) => ({ now: 0, runningCount: running, finishedCount: 0, running: [], finished: [] })

  test('the instruction is sent once while an agent runs, so a session that keeps agents busy still hands off', async () => {
    const s = rollover({ subagents: () => snap(1) }, [old({ transcriptPath: '/t/sid-old.jsonl' })])
    await s.core.onHook(stop())
    expect(inbound(s)).toHaveLength(1)
    await s.core.onHook(stop())
    expect(inbound(s)).toHaveLength(1)
  })

  test('handoff is refused without launching while an agent runs', async () => {
    const s = rollover({ subagents: () => snap(2) }, [old({ transcriptPath: '/t/sid-old.jsonl' })])
    expect(await s.core.onHandoff('old', writeNote(s.home, 'note'))).toEqual({ ok: false, error: 'background_agents_running' })
    expect([...s.fakes.called('startNew'), ...s.fakes.called('close')]).toEqual([])
  })
})
