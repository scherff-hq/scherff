import { afterAll, describe, expect, test } from 'bun:test'
import { instructionText, notePathFor } from '../src/index'
import { command, done, errorOf, ofType, tick, type CoreSetup } from './support/core'
import {
  acpCalls,
  fakeAcp,
  gnew,
  gold,
  inbound,
  old,
  rollover,
  stop,
  waitPolls,
  withAcp,
  withoutRollover,
  writeNote,
  writeNoteFor,
  type Rollover,
} from './support/rollover'
import { cleanupDirs } from './support/sessions'

afterAll(cleanupDirs)

describe('rollover start and targets', () => {
  test('start sends the instruction at once to a Claude session below the threshold', async () => {
    const s = rollover({}, [old({ contextUsed: 10 })])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'claude', keep: false }))
    expect(inbound(s)).toEqual([['bridge', 'old', { type: 'inbound', text: instructionText('continue', { kind: 'file', path: notePathFor(s.home, 'old') }) }]])
  })

  test('start sends the instruction to a provider session through acp.inbound', async () => {
    const s = withAcp([gold({ contextUsed: 10 })], ['gold'])
    done(await command(s, 'rolloverStart', { tag: 'gold', provider: 'claude', keep: false }))
    expect(acpCalls(s, 'acp.inbound')).toEqual([['acp.inbound', 'gold', instructionText('continue', { kind: 'tool' })]])
    expect(inbound(s)).toEqual([])
  })

  test('start on a busy provider session waits for its next Stop', async () => {
    const s = withAcp([gold({ status: 'busy', contextUsed: 10 })], ['gold'])
    done(await command(s, 'rolloverStart', { tag: 'gold', provider: 'claude', keep: false }))
    expect(acpCalls(s, 'acp.inbound')).toEqual([])
    await s.core.onHook(stop({ tag: 'gold', session_id: 'sid-old' }))
    expect(acpCalls(s, 'acp.inbound')).toEqual([['acp.inbound', 'gold', instructionText('continue', { kind: 'tool' })]])
  })

  test('start refuses an unknown session, a missing config, a running agent and an unknown provider', async () => {
    const s = withAcp([old()])
    expect(errorOf(await command(s, 'rolloverStart', { tag: 'nope', provider: 'claude', keep: false })).code).toBe('unknown_session')
    expect(errorOf(await command(s, 'rolloverStart', { tag: 'old', provider: 'nope', keep: false })).code).toBe('provider_unknown')
    const off = withoutRollover()
    expect(errorOf(await command(off, 'rolloverStart', { tag: 'old', provider: 'claude', keep: false })).code).toBe('rollover_not_configured')
    const busy = rollover({ subagents: () => ({ now: 0, runningCount: 1, finishedCount: 0, running: [], finished: [] }) }, [
      old({ transcriptPath: '/t/sid-old.jsonl' }),
    ])
    expect(errorOf(await command(busy, 'rolloverStart', { tag: 'old', provider: 'claude', keep: false })).code).toBe('background_agents_running')
    expect(inbound(s)).toEqual([])
  })

  test('handoff to gemini opens an ACP session with the chosen account and sends the note there', async () => {
    const s = withAcp([old()], ['gnew'])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', accountId: 'ae1', keep: false }))
    const p = s.core.onHandoff('old', writeNote(s.home, 'the note body'))
    await tick()
    expect(acpCalls(s, 'acp.start')).toEqual([['acp.start', 'gemini', '/x/demo', 'demo 2', 'ae1']])
    expect(s.fakes.called('startNew')).toEqual([])
    s.fakes.sessions = [...s.fakes.sessions, gnew()]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(acpCalls(s, 'acp.inbound')).toEqual([['acp.inbound', 'gnew', 'the note body']])
    expect(s.fakes.called('close')).toEqual([['close', 'old', '%3']])
    expect(ofType(s.received, 'rollover')).toEqual([{ type: 'rollover', tag: 'old', toTitle: 'demo 2', toTag: 'gnew', toProvider: 'gemini', keep: false }])
  })

  test('a handoff on the same account keeps the chosen model, another account starts on its default', async () => {
    const same = withAcp([gold({ model: 'luna[low]' })], ['gold'])
    done(await command(same, 'rolloverStart', { tag: 'gold', provider: 'gemini', accountId: 'ae1', keep: false }))
    void same.core.onHandoff('gold', writeNoteFor(same.home, 'gold', 'note'))
    await tick()
    expect(acpCalls(same, 'acp.start')).toEqual([['acp.start', 'gemini', '/x/demo', 'demo 2', 'ae1', 'luna[low]']])
    const other = withAcp([gold({ model: 'luna[low]' })], ['gold'])
    done(await command(other, 'rolloverStart', { tag: 'gold', provider: 'gemini', accountId: 'ae2', keep: false }))
    void other.core.onHandoff('gold', writeNoteFor(other.home, 'gold', 'note'))
    await tick()
    expect(acpCalls(other, 'acp.start')).toEqual([['acp.start', 'gemini', '/x/demo', 'demo 2', 'ae2']])
  })

  test('handoff from gemini to claude ends the ACP session', async () => {
    const s = withAcp([gold()], ['gold'])
    done(await command(s, 'rolloverStart', { tag: 'gold', provider: 'claude', accountId: 'h2', keep: false }))
    const p = s.core.onHandoff('gold', writeNoteFor(s.home, 'gold', 'the note'))
    await tick()
    expect(s.fakes.called('startNew')).toEqual([['startNew', '/x/demo', 'demo 2', 'h2']])
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2', contextUsed: undefined })]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(inbound(s, 'new')).toEqual([['bridge', 'new', { type: 'inbound', text: 'the note' }]])
    expect(acpCalls(s, 'acp.end')).toEqual([['acp.end', 'gold']])
    expect(s.fakes.called('close')).toEqual([])
    expect(ofType(s.received, 'rollover')[0]).toMatchObject({ toProvider: 'claude', keep: false })
  })

  test('keep leaves the old session open', async () => {
    const s = withAcp([old()])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: true }))
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, gnew()]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(s.fakes.called('close')).toEqual([])
    expect(acpCalls(s, 'acp.end')).toEqual([])
    expect(ofType(s.received, 'rollover')[0]).toMatchObject({ keep: true, toProvider: 'gemini' })
  })

  test('a target that fails to open keeps the old session and reports the error', async () => {
    const holder: { s?: Rollover } = {}
    const acp = { ...fakeAcp(() => holder.s as CoreSetup, []), start: () => Promise.reject(new Error('not logged in')) }
    const s = rollover({ acp }, [old()])
    holder.s = s
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: false }))
    expect(await s.core.onHandoff('old', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'internal' })
    expect(s.fakes.called('close')).toEqual([])
    expect(ofType(s.received, 'rollover')).toEqual([])
    expect(ofType(s.received, 'rolloverFailed')).toEqual([
      { type: 'rolloverFailed', tag: 'old', toProvider: 'gemini', error: { code: 'internal', detail: 'Error: not logged in' } },
    ])
  })

  test('a target whose provider is gone reports provider_unknown with the machine name', async () => {
    const holder: { s?: Rollover } = {}
    const available = { value: true }
    const acp = { ...fakeAcp(() => holder.s as CoreSetup, []), has: () => available.value }
    const s = rollover({ acp }, [old({ contextUsed: 10 })])
    holder.s = s
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: false }))
    available.value = false
    expect(await s.core.onHandoff('old', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'provider_unknown' })
    expect(ofType(s.received, 'rolloverFailed')).toEqual([
      { type: 'rolloverFailed', tag: 'old', toProvider: 'gemini', error: { code: 'provider_unknown', params: { provider: 'gemini', machine: 'MacBook' } } },
    ])
  })

  test('no hello in time tells the hub and clears the target', async () => {
    const s = withAcp([old({ contextUsed: 10 })])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: false }))
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await waitPolls(s, 11)
    expect(await p).toEqual({ ok: false, error: 'rollover_hello_timeout' })
    expect(ofType(s.received, 'rolloverFailed')).toEqual([
      { type: 'rolloverFailed', tag: 'old', toProvider: 'gemini', error: { code: 'rollover_hello_timeout' } },
    ])
    expect(await s.core.onHandoff('old', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'rollover_not_requested' })
  })

  test('a target whose session cannot take the note is closed and reported', async () => {
    const s = rollover({}, [old({ contextUsed: 10 })])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'claude', keep: false }))
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, old({ tag: 'new', name: 'demo 2', contextUsed: undefined })]
    s.fakes.bridgeUp = false
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: false, error: 'session_not_connected' })
    expect(s.fakes.called('close')).toEqual([['close', 'new', undefined]])
    expect(ofType(s.received, 'rolloverFailed')).toHaveLength(1)
    expect(ofType(s.received, 'rollover')).toEqual([])
  })

  test('an ACP target whose delivery throws is ended and reported', async () => {
    const holder: { s?: Rollover } = {}
    const acp = {
      ...fakeAcp(() => holder.s as CoreSetup, ['gnew']),
      inbound: () => {
        throw new Error('child gone')
      },
    }
    const s = rollover({ acp }, [old({ contextUsed: 10 })])
    holder.s = s
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: false }))
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, gnew()]
    await waitPolls(s, 1)
    expect((await p).ok).toBe(false)
    expect(acpCalls(s, 'acp.end')).toEqual([['acp.end', 'gnew']])
    expect(ofType(s.received, 'rolloverFailed')).toHaveLength(1)
  })

  test('an automatic rollover that fails does not report to the hub', async () => {
    const s = rollover({}, [gold()])
    await s.core.onHandoff('gold', writeNoteFor(s.home, 'gold', 'n'))
    expect(ofType(s.received, 'rolloverFailed')).toEqual([])
  })

  test('the instruction for a manual continue does not claim the context is large and an ACP one asks for the note in the tool call', () => {
    const file = instructionText('continue', { kind: 'file', path: '/h/handoff/t.md' })
    expect(file).not.toContain('getting large')
    expect(file).toContain('/h/handoff/t.md')
    expect(instructionText('size', { kind: 'file', path: '/h/handoff/t.md' })).toContain('getting large')
    const tool = instructionText('continue', { kind: 'tool' })
    expect(tool).toContain('note argument')
    expect(tool).not.toContain('.md')
    expect(instructionText('size', { kind: 'tool' })).toContain('getting large')
  })

  test('start twice is refused and sends one instruction', async () => {
    const s = rollover({}, [old({ contextUsed: 10 })])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'claude', keep: true }))
    expect(errorOf(await command(s, 'rolloverStart', { tag: 'old', provider: 'claude', keep: false })).code).toBe('rollover_in_progress')
    expect(inbound(s)).toHaveLength(1)
  })

  test('start is refused while an automatic instruction is pending', async () => {
    const s = rollover()
    await s.core.onHook(stop())
    expect(errorOf(await command(s, 'rolloverStart', { tag: 'old', provider: 'claude', keep: true })).code).toBe('rollover_in_progress')
    expect(inbound(s)).toHaveLength(1)
  })

  test('start on a busy provider session twice is refused as well', async () => {
    const s = withAcp([gold({ status: 'busy', contextUsed: 10 })], ['gold'])
    done(await command(s, 'rolloverStart', { tag: 'gold', provider: 'claude', keep: false }))
    expect(errorOf(await command(s, 'rolloverStart', { tag: 'gold', provider: 'claude', keep: false })).code).toBe('rollover_in_progress')
  })

  test('a handoff with no stored target below the threshold is refused', async () => {
    const s = rollover({}, [old({ contextUsed: 10 })])
    expect(await s.core.onHandoff('old', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'rollover_not_requested' })
    expect(s.fakes.called('startNew')).toEqual([])
    expect(ofType(s.received, 'rolloverFailed')).toEqual([])
  })

  test('after a keep handoff a second spontaneous handoff is refused and a new start is allowed', async () => {
    const s = withAcp([old({ contextUsed: 10 })])
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: true }))
    const p = s.core.onHandoff('old', writeNote(s.home, 'n'))
    await tick()
    s.fakes.sessions = [...s.fakes.sessions, gnew()]
    await waitPolls(s, 1)
    expect((await p).ok).toBe(true)
    expect(await s.core.onHandoff('old', writeNote(s.home, 'n'))).toEqual({ ok: false, error: 'rollover_in_progress' })
    expect(acpCalls(s, 'acp.start')).toHaveLength(1)
    s.fakes.sessions = [old({ contextUsed: 2000 }), gnew()]
    await s.core.onHook(stop())
    expect(inbound(s, 'old')).toHaveLength(1)
    done(await command(s, 'rolloverStart', { tag: 'old', provider: 'gemini', keep: true }))
    expect(inbound(s, 'old')).toHaveLength(2)
  })

  test('a target of a provider session that ends is dropped', async () => {
    const s = withAcp([gold({ status: 'busy', contextUsed: 10 })], ['gold'])
    done(await command(s, 'rolloverStart', { tag: 'gold', provider: 'claude', keep: false }))
    s.fakes.sessions = [gold({ connected: false, status: 'ended', contextUsed: 10 })]
    s.core.onBridgeChange(s.fakes.sessions[0] as never)
    s.fakes.sessions = [gold({ status: 'busy', contextUsed: 10 })]
    expect(await s.core.onHandoff('gold', writeNoteFor(s.home, 'gold', 'n'))).toEqual({ ok: false, error: 'rollover_not_requested' })
  })

  test('the automatic threshold rollover stays on the same provider and account', async () => {
    const s = withAcp([gold()], ['gold', 'gnew'])
    await s.core.onHook(stop({ tag: 'gold', session_id: 'sid-old' }))
    expect(acpCalls(s, 'acp.inbound')).toEqual([['acp.inbound', 'gold', instructionText('size', { kind: 'tool' })]])
    const p = s.core.onHandoff('gold', writeNoteFor(s.home, 'gold', 'n'))
    await tick()
    expect(acpCalls(s, 'acp.start')).toEqual([['acp.start', 'gemini', '/x/demo', 'demo 2', 'ae1']])
    s.fakes.sessions = [...s.fakes.sessions, gnew()]
    await waitPolls(s, 1)
    expect(await p).toEqual({ ok: true, title: 'demo 2' })
    expect(acpCalls(s, 'acp.end')).toEqual([['acp.end', 'gold']])
    expect(ofType(s.received, 'rollover')[0]).toMatchObject({ toProvider: 'gemini', keep: false })
  })

  test('an automatic rollover of a session whose provider is gone fails and keeps it', async () => {
    const s = rollover({}, [gold()])
    expect(await s.core.onHandoff('gold', writeNoteFor(s.home, 'gold', 'n'))).toEqual({ ok: false, error: 'provider_unknown' })
    expect(s.fakes.called('startNew')).toEqual([])
    expect(s.fakes.called('close')).toEqual([])
  })
})
