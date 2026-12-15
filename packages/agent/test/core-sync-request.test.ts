import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { COMMAND_TIMEOUTS_MS, MAX_SYNC_TIMEOUT_S, SYNC_REQUEST_TIMEOUT_MS } from '@scherff/protocol'
import { RemoteCache } from '../src/index'
import { first, ofType, sendCommand, setup, tick, ticks, waitResult } from './support/core'
import { favoriteSetup, gate, withGit } from './support/sync'

const NOTICE = { code: 'sync_pulled', params: { name: 'mac' } } as const

describe('requestSync', () => {
  test('sends a syncRequest and resolves with the reply', async () => {
    const { core, received, hub } = setup()
    const p = core.requestSync('/x/demo')
    await tick()
    const sent = first(received, 'syncRequest')
    expect(sent).toMatchObject({ cwd: '/x/demo', requestId: 'id-1' })
    hub.send({ type: 'syncReply', requestId: sent.requestId, notices: [NOTICE] })
    expect(await p).toEqual({ notices: [NOTICE] })
  })

  test('the safety timer outlasts the longest hub sync', () => {
    expect(SYNC_REQUEST_TIMEOUT_MS).toBe(MAX_SYNC_TIMEOUT_S * 1000 + COMMAND_TIMEOUTS_MS.syncApply + 15_000)
  })

  test('a hub reply at 59 s is relayed, not dropped', async () => {
    const { core, clock, hub, received } = setup()
    const p = core.requestSync('/x/demo')
    await tick()
    clock.advance(59_000)
    await tick()
    hub.send({ type: 'syncReply', requestId: first(received, 'syncRequest').requestId, notices: [NOTICE] })
    expect(await p).toEqual({ notices: [NOTICE] })
  })

  test('always waits the full request budget, there is no deps override', async () => {
    const { core, clock } = setup({ syncTimeoutMs: 5 } as never)
    let finished = false
    const p = core.requestSync('/x/demo').then((r) => ((finished = true), r))
    await tick()
    clock.advance(SYNC_REQUEST_TIMEOUT_MS - 1)
    await tick()
    expect(finished).toBe(false)
    clock.advance(1)
    expect(await p).toEqual({})
  })

  test('resolves empty on timeout and ignores unknown replies', async () => {
    const { core, clock, hub } = setup()
    const p = core.requestSync('/x/demo', 5_000)
    hub.send({ type: 'syncReply', requestId: 'nope', notices: [NOTICE] })
    await tick()
    clock.advance(5_000)
    expect(await p).toEqual({})
  })

  test('resolves empty when the hub is unreachable or the link drops', async () => {
    const detached = setup()
    detached.core.detach()
    expect(await detached.core.requestSync('/x/demo')).toEqual({})
    const dropped = setup()
    const p = dropped.core.requestSync('/x/demo')
    await tick()
    dropped.pair.agent.close()
    expect(await p).toEqual({})
  })
})

describe('requestSync while a syncApply runs', () => {
  async function blocked() {
    const demo = mkdtempSync(join(tmpdir(), 'sch-ap-'))
    const g = gate()
    const s = favoriteSetup(
      [demo],
      withGit(async () => (await g.wait, { code: 1, out: 'boom' })),
    )
    const apply = sendCommand(s.hub, 'syncApply', { path: demo, target: { sha: 'a'.repeat(40), wip: true, refs: ['scherff/wip/mac/main'] } })
    await tick()
    return { demo, g, s, apply }
  }

  test('timing out while an apply runs on that path waits for the apply, then for the reply', async () => {
    const { demo, g, s, apply } = await blocked()
    const p = s.core.requestSync(demo, 5_000)
    let finished = false
    void p.then(() => (finished = true))
    await tick()
    s.clock.advance(5_000)
    await tick()
    expect(finished).toBe(false)
    g.open()
    await waitResult(s.received, apply)
    await tick()
    expect(finished).toBe(false)
    s.hub.send({ type: 'syncReply', requestId: first(s.received, 'syncRequest').requestId, notices: [NOTICE] })
    expect(await p).toEqual({ notices: [NOTICE] })
  })

  test('re-arms after the apply and resolves empty if the hub stays silent', async () => {
    const { demo, g, s, apply } = await blocked()
    const p = s.core.requestSync(demo, 5_000)
    await tick()
    s.clock.advance(5_000)
    g.open()
    await waitResult(s.received, apply)
    await tick()
    s.clock.advance(5_000)
    expect(await p).toEqual({})
  })
})

describe('terminalSync', () => {
  const noGit = (calls: string[][], out = '') =>
    withGit((_c, args) => {
      calls.push(args)
      return Promise.resolve({ code: out === '' ? 1 : 0, out })
    })

  test('answers {} without a hub message for a cwd outside favorites and without a matching origin', async () => {
    const calls: string[][] = []
    const s = setup(noGit(calls))
    const other = mkdtempSync(join(tmpdir(), 'sch-ts-'))
    expect(await s.core.terminalSync(other)).toEqual({})
    expect(await s.core.terminalSync(other)).toEqual({})
    expect(await s.core.terminalSync('relative/dir')).toEqual({})
    expect(ofType(s.received, 'syncRequest')).toEqual([])
    expect(calls).toEqual([['remote', 'get-url', 'origin']])
  })

  test('answers {} when there is no git service at all', async () => {
    const s = setup()
    expect(await s.core.terminalSync('/x/demo')).toEqual({})
    expect(ofType(s.received, 'syncRequest')).toEqual([])
  })

  test('for a favorite sends a syncRequest without any git call and relays the reply', async () => {
    const calls: string[][] = []
    const demo = mkdtempSync(join(tmpdir(), 'sch-ts-'))
    const s = setup(noGit(calls), (f) => (f.favorites = [{ label: 'demo', path: demo, repo: 'git@x:demo.git' }]))
    mkdirSync(join(demo, 'sub'))
    const p = s.core.terminalSync(`${demo}/sub`)
    await tick()
    const sent = first(s.received, 'syncRequest')
    expect(sent).toMatchObject({ cwd: `${demo}/sub` })
    expect(sent.choice).toBeUndefined()
    expect(sent.remote).toBeUndefined()
    s.hub.send({ type: 'syncReply', requestId: sent.requestId, notices: [NOTICE] })
    expect(await p).toEqual({ notices: [NOTICE] })
    expect(calls).toEqual([])
  })

  test('for a worktree whose origin matches a favorite repo sends a syncRequest, origin cached', async () => {
    const calls: string[][] = []
    const s = setup(noGit(calls, 'https://x/demo\n'), (f) => (f.favorites = [{ label: 'demo', path: '/x/demo', repo: 'git@x:demo.git' }]))
    const wt = mkdtempSync(join(tmpdir(), 'sch-ts-'))
    for (let n = 1; n <= 2; n++) {
      const p = s.core.terminalSync(wt)
      await tick()
      const sent = ofType(s.received, 'syncRequest')
      expect(sent.length).toBe(n)
      expect(sent[n - 1]?.remote).toBe('https://x/demo')
      s.hub.send({ type: 'syncReply', requestId: sent[n - 1]?.requestId ?? '', notices: [NOTICE] })
      expect(await p).toEqual({ notices: [NOTICE] })
    }
    expect(calls).toEqual([['remote', 'get-url', 'origin']])
  })

  test('passes the choice and token to the hub and relays the new choice', async () => {
    const demo = mkdtempSync(join(tmpdir(), 'sch-ts-'))
    const s = setup(noGit([]), (f) => (f.favorites = [{ label: 'demo', path: demo, repo: 'git@x:demo.git' }]))
    const p = s.core.terminalSync(demo, { choice: 'remote', token: 'tok' })
    await tick()
    const sent = first(s.received, 'syncRequest')
    expect(sent).toMatchObject({ cwd: demo, choice: 'remote', token: 'tok' })
    s.hub.send({ type: 'syncReply', requestId: sent.requestId, choice: { name: 'mac', token: 't2' } })
    expect(await p).toEqual({ choice: { name: 'mac', token: 't2' } })
  })
})

describe('RemoteCache.lookup', () => {
  test('a lookup during an in-flight get() waits for the same resolve', async () => {
    let calls = 0
    const git = async () => {
      calls++
      await Bun.sleep(20)
      return { code: 0, out: 'https://x/r\n' }
    }
    const cache = new RemoteCache(git, () => undefined)
    expect(cache.get('/w')).toBeUndefined()
    expect(await cache.lookup('/w')).toBe('https://x/r')
    expect(calls).toBe(1)
  })
})

describe('trust request', () => {
  test('sends a trustRequest and resolves with the hub answer', async () => {
    const { core, received, hub } = setup()
    const p = core.requestTrust('/x/other', new AbortController().signal)
    await tick()
    const sent = first(received, 'trustRequest')
    expect(sent.cwd).toBe('/x/other')
    hub.send({ type: 'trustReply', requestId: sent.requestId, trust: true })
    expect(await p).toBe(true)
  })

  test('aborting sends trustCancel once and resolves undefined; a late reply is ignored', async () => {
    const { core, received, hub } = setup()
    const ctrl = new AbortController()
    const p = core.requestTrust('/x/other', ctrl.signal)
    await tick()
    const sent = first(received, 'trustRequest')
    ctrl.abort()
    expect(await p).toBeUndefined()
    hub.send({ type: 'trustReply', requestId: sent.requestId, trust: true })
    await tick()
    expect(ofType(received, 'trustCancel')).toEqual([{ type: 'trustCancel', requestId: sent.requestId }])
  })

  test('a relative path, an aborted signal or a lost link is not answered', async () => {
    const { core, received, pair } = setup()
    expect(await core.requestTrust('x', new AbortController().signal)).toBeUndefined()
    const aborted = new AbortController()
    aborted.abort()
    expect(await core.requestTrust('/x/other', aborted.signal)).toBeUndefined()
    expect(ofType(received, 'trustRequest')).toEqual([])
    const waiting = core.requestTrust('/x/other', new AbortController().signal)
    await tick()
    pair.agent.close()
    expect(await waiting).toBeUndefined()
    await ticks(1)
  })
})
