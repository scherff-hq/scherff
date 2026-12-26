import { mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import type { AgentToBridge } from '@scherff/protocol'
import type { AgentAcp } from '../src/index'
import { command, dataOf, done, errorOf, session, setup, ticks } from './support/core'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

function recordingAcp(calls: unknown[][]): AgentAcp {
  return {
    providers: () => [],
    has: (provider) => provider === 'gemini',
    owns: (tag) => tag === 'acp-1',
    start: (provider, cwd, name, accountId) => {
      calls.push(['acp.start', provider, cwd, name, accountId])
      return Promise.resolve('acp-2')
    },
    resume: (provider, cwd, sessionId, name, accountId) => {
      calls.push(['acp.resume', provider, cwd, sessionId, name, accountId])
      return Promise.resolve()
    },
    switchAccount: (provider, cwd, sessionId, accountId) => {
      calls.push(['acp.switchAccount', provider, cwd, sessionId, accountId])
      return Promise.resolve()
    },
    setModel: (tag, model) => {
      calls.push(['acp.setModel', tag, model])
      return Promise.resolve()
    },
    modelOf: () => undefined,
    inbound: () => undefined,
    verdict: () => undefined,
    end: () => Promise.resolve(true),
    past: () => [],
  }
}

describe('commands', () => {
  test('inbound and verdict go to the bridge and mark the session busy', async () => {
    const s = setup()
    done(await command(s, 'inbound', { tag: 'tag-1', text: 'hello' }))
    done(await command(s, 'verdict', { tag: 'tag-1', requestId: 'p1', behavior: 'deny' }))
    const bridge = (msg: AgentToBridge) => ['bridge', 'tag-1', msg]
    expect(s.fakes.calls).toEqual([
      bridge({ type: 'inbound', text: 'hello' }),
      ['busy', 'tag-1'],
      bridge({ type: 'verdict', request_id: 'p1', behavior: 'deny' }),
      ['busy', 'tag-1'],
    ])
  })

  test('inbound to a missing bridge is an error result carrying the tag', async () => {
    const s = setup({}, (f) => (f.bridgeUp = false))
    expect(errorOf(await command(s, 'inbound', { tag: 'tag-9', text: 'x' }))).toEqual({ code: 'session_not_connected', params: { tag: 'tag-9' } })
    expect(s.fakes.called('busy')).toEqual([])
    expect(errorOf(await command(s, 'verdict', { tag: 'tag-9', requestId: 'p', behavior: 'allow' })).code).toBe('session_not_connected')
  })

  test('a verdict answers an open permission so the hello no longer carries it', async () => {
    const s = setup()
    s.core.onPermissionRequest('tag-1', { type: 'permission_request', request_id: 'p1', tool_name: 'Bash', description: 'd', input_preview: 'p' })
    expect(s.core.hello().permissions?.map((p) => p.request.request_id)).toEqual(['p1'])
    done(await command(s, 'verdict', { tag: 'tag-1', requestId: 'p1', behavior: 'allow' }))
    expect(s.core.hello().permissions).toEqual([])
  })

  test('launch, resume and stop delegate to the launcher', async () => {
    const s = setup()
    expect(dataOf(await command(s, 'launch', { provider: 'claude', cwd: '/x/demo', name: 'trial', accountId: 'h2' }))).toEqual({ tag: 'new-tag' })
    await command(s, 'launch', { provider: 'claude', cwd: '/x/demo/gate' })
    await command(s, 'resume', { provider: 'claude', cwd: '/x/demo', sessionId: 'sid-old', accountId: 'h2' })
    await command(s, 'stop', { tag: 'tag-1' })
    expect(s.fakes.calls).toEqual([
      ['startNew', '/x/demo', 'trial', 'h2'],
      ['startNew', '/x/demo/gate', undefined, undefined],
      ['resume', '/x/demo', 'sid-old', 'h2'],
      ['stop', 'tag-1'],
    ])
  })

  test('isHosted is true for an ACP session and never asks the launcher', async () => {
    const s = setup({ acp: recordingAcp([]) })
    expect(dataOf(await command(s, 'isHosted', { tag: 'acp-1' }))).toEqual({ hosted: true })
    expect(s.fakes.called('isHosted')).toEqual([])
  })

  test('launch passes the model to the launcher', async () => {
    const s = setup()
    await command(s, 'launch', { provider: 'claude', cwd: '/x/demo', accountId: 'h2', model: 'm1' })
    expect(s.fakes.calls).toEqual([['startNew', '/x/demo', undefined, 'h2', 'm1']])
  })

  test('launch and resume pass the account to the ACP backend', async () => {
    const calls: unknown[][] = []
    const s = setup({ acp: recordingAcp(calls) })
    expect(dataOf(await command(s, 'launch', { provider: 'gemini', cwd: '/x/demo', accountId: 'a1b2c3d4' }))).toEqual({ tag: 'acp-2' })
    done(await command(s, 'resume', { provider: 'gemini', cwd: '/x/demo', sessionId: 'g1', accountId: 'a1b2c3d4' }))
    done(await command(s, 'launch', { provider: 'gemini', cwd: '/x/demo' }))
    expect(calls).toEqual([
      ['acp.start', 'gemini', '/x/demo', undefined, 'a1b2c3d4'],
      ['acp.resume', 'gemini', '/x/demo', 'g1', undefined, 'a1b2c3d4'],
      ['acp.start', 'gemini', '/x/demo', undefined, undefined],
    ])
  })

  test('stopIfDetached, isDetached and close relay the launcher verdict', async () => {
    const s = setup()
    expect(dataOf(await command(s, 'stopIfDetached', { tag: 'tag-1' }))).toEqual({ stopped: true })
    expect(dataOf(await command(s, 'stopIfDetached', { tag: 'tag-2' }))).toEqual({ stopped: false })
    expect(dataOf(await command(s, 'isDetached', { tag: 'tag-1' }))).toEqual({ detached: true })
    expect(dataOf(await command(s, 'isDetached', { tag: 'tag-2' }))).toEqual({ detached: false })
    expect(dataOf(await command(s, 'close', { tag: 'tag-1', pane: '%3' }))).toEqual({ closed: true })
    expect(dataOf(await command(s, 'close', { tag: 'tag-2' }))).toEqual({ closed: false })
    expect(s.fakes.called('close')).toEqual([
      ['close', 'tag-1', '%3'],
      ['close', 'tag-2', undefined],
    ])
  })

  test('isHosted asks the launcher with the pid', async () => {
    const s = setup()
    expect(dataOf(await command(s, 'isHosted', { tag: 'tag-1', pid: 42 }))).toEqual({ hosted: true })
    expect(s.fakes.called('isHosted')).toEqual([['isHosted', 'tag-1', 42]])
  })

  test('pastSessions lists from the injected index and is empty without one', async () => {
    const past = { sessionId: 'sid-1', cwd: '/x/demo', title: 'old work', mtime: 1 }
    const seen: unknown[][] = []
    const withIndex = setup({ listPast: (cwd, limit) => (seen.push([cwd, limit]), [past]) })
    expect(dataOf(await command(withIndex, 'pastSessions', { cwd: '/x/demo', limit: 3 }))).toEqual({ sessions: [past] })
    expect(seen).toEqual([['/x/demo', 3]])
    expect(dataOf(await command(setup(), 'pastSessions', { cwd: '/x/demo' }))).toEqual({ sessions: [] })
  })

  test('subagents reads next to the tracked transcript with the agent clock and answers nothing for an unknown tag', async () => {
    const seen: [string, number][] = []
    const snap = { now: 1_000, runningCount: 0, finishedCount: 0, running: [], finished: [] }
    const s = setup({
      subagents: (path, now) => {
        seen.push([path, now])
        return snap
      },
    })
    s.core.trackTranscript('sid-1', '/p/proj/sid-1.jsonl')
    expect(dataOf(await command(s, 'subagents', { tag: 'tag-1' }))).toEqual(snap)
    expect(seen).toEqual([['/p/proj/sid-1.jsonl', 1_000]])
    done(await command(s, 'subagents', { tag: 'tag-9' }))
    expect(seen).toHaveLength(1)
  })

  test('resume passes the conversation name to the launcher', async () => {
    const s = setup()
    done(await command(s, 'resume', { provider: 'claude', cwd: '/x/demo', sessionId: 'sid-9', name: 'plan 2' }))
    expect(s.fakes.calls).toEqual([['resume', '/x/demo', 'sid-9', undefined, 'plan 2']])
  })

  test('resume refuses a conversation that is already open here', async () => {
    const s = setup()
    expect(errorOf(await command(s, 'resume', { provider: 'claude', cwd: '/x/demo', sessionId: 'sid-1' }))).toEqual({
      code: 'session_open',
      params: { session: 'sid-1' },
    })
    expect(s.fakes.calls).toEqual([])
    s.fakes.sessions = [session({ status: 'ended' }), session({ tag: 'tag-2', connected: false })]
    done(await command(s, 'resume', { provider: 'claude', cwd: '/x/demo', sessionId: 'sid-1' }))
    expect(s.fakes.calls).toEqual([['resume', '/x/demo', 'sid-1', undefined]])
  })

  test('answerQuestion types into the session pane and relays the result', async () => {
    const typed: unknown[][] = []
    const s = setup({
      typer: {
        type: (pane, qs, picks) => {
          typed.push([pane, qs, picks])
          return Promise.resolve('sent')
        },
      },
    })
    s.fakes.sessions = [session({ pane: '%3' }), session({ tag: 'tag-2', sessionId: 'sid-2' })]
    const questions = [{ question: 'Q?', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false }]
    const picks = [{ option: 1 }]
    expect(dataOf(await command(s, 'answerQuestion', { tag: 'tag-1', questions, picks }))).toEqual({ result: 'sent' })
    expect(typed).toEqual([['%3', questions, picks]])
    expect(dataOf(await command(s, 'answerQuestion', { tag: 'tag-2', questions, picks }))).toEqual({ result: 'no-pane' })
    expect(dataOf(await command(s, 'answerQuestion', { tag: 'nope', questions, picks }))).toEqual({ result: 'no-pane' })
    expect(typed.length).toBe(1)
  })

  test('terminal runs the op in the session pane and reports a missing pane', async () => {
    const ran: unknown[][] = []
    const s = setup({ terminal: { run: (pane, op) => (ran.push([pane, op]), Promise.resolve({ ok: true, screen: 'S' })) } })
    s.fakes.sessions = [session({ pane: '%3' }), session({ tag: 'tag-2', sessionId: 'sid-2' })]
    expect(dataOf(await command(s, 'terminal', { tag: 'tag-1', keys: ['Down'], screen: true }))).toEqual({ ok: true, screen: 'S' })
    expect(ran).toEqual([['%3', { keys: ['Down'], screen: true }]])
    expect(dataOf(await command(s, 'terminal', { tag: 'tag-2', type: '! ls' }))).toEqual({ noPane: true })
    expect(ran.length).toBe(1)
  })

  test('term commands open a stream on the session pane, forward input and close, and a lost hub closes all', async () => {
    const calls: unknown[][] = []
    const view = { cols: 80, rows: 24, cursorX: 1, cursorY: 2, snapshot: 'S' }
    const term = {
      open: (pane: string, id: string) => (calls.push(['open', pane, id]), Promise.resolve(view)),
      input: (id: string, data: string) => (calls.push(['input', id, data]), Promise.resolve({ ok: true })),
      close: (id: string) => void calls.push(['close', id]),
      closeAll: () => void calls.push(['closeAll']),
    }
    const s = setup({ term })
    calls.length = 0
    s.fakes.sessions = [session({ pane: '%3' }), session({ tag: 'tag-2', sessionId: 'sid-2' })]
    expect(dataOf(await command(s, 'termOpen', { tag: 'tag-1', streamId: 's1' }))).toEqual(view)
    expect(dataOf(await command(s, 'termOpen', { tag: 'tag-2', streamId: 's2' }))).toEqual({ noPane: true })
    expect(dataOf(await command(s, 'termInput', { streamId: 's1', data: 'ls\r' }))).toEqual({ ok: true })
    done(await command(s, 'termClose', { streamId: 's1' }))
    expect(calls).toEqual([
      ['open', '%3', 's1'],
      ['input', 's1', 'ls\r'],
      ['close', 's1'],
    ])
    s.core.detach()
    expect(calls.at(-1)).toEqual(['closeAll'])
  })

  test('an activity stream answers termOpen for its tag before the pane lookup, refuses input and closes with the stream', async () => {
    const calls: unknown[][] = []
    const view = { cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'A', readOnly: true }
    const activity = {
      open: (tag: string, id: string) => (calls.push(['open', tag, id]), tag === 'tag-g' ? view : undefined),
      has: (id: string) => id === 'a1',
      close: (id: string) => void calls.push(['close', id]),
      closeAll: () => void calls.push(['closeAll']),
    }
    const term = {
      open: () => Promise.resolve(undefined),
      input: () => Promise.resolve({ ok: true }),
      close: () => undefined,
      closeAll: () => undefined,
    }
    const s = setup({ term, activity })
    calls.length = 0
    expect(dataOf(await command(s, 'termOpen', { tag: 'tag-g', streamId: 'a1' }))).toEqual(view)
    expect(dataOf(await command(s, 'termOpen', { tag: 'tag-1', streamId: 'a2' }))).toEqual({ noPane: true })
    expect(dataOf(await command(s, 'termInput', { streamId: 'a1', data: 'x' }))).toEqual({ ok: false })
    expect(dataOf(await command(s, 'termInput', { streamId: 'other', data: 'x' }))).toEqual({ ok: true })
    done(await command(s, 'termClose', { streamId: 'a1' }))
    s.core.detach()
    expect(calls).toEqual([['open', 'tag-g', 'a1'], ['open', 'tag-1', 'a2'], ['close', 'a1'], ['closeAll']])
  })

  test('a pane that cannot be streamed reports no pane', async () => {
    const term = { open: () => Promise.resolve(undefined), input: () => Promise.resolve({ ok: true }), close: () => undefined, closeAll: () => undefined }
    const s = setup({ term })
    s.fakes.sessions = [session({ pane: '%3' })]
    expect(dataOf(await command(s, 'termOpen', { tag: 'tag-1', streamId: 's1' }))).toEqual({ noPane: true })
  })

  test('term commands without a terminal stream service report no pane', async () => {
    const s = setup()
    s.fakes.sessions = [session({ pane: '%3' })]
    expect(dataOf(await command(s, 'termOpen', { tag: 'tag-1', streamId: 's1' }))).toEqual({ noPane: true })
    expect(dataOf(await command(s, 'termInput', { streamId: 's1', data: 'x' }))).toEqual({ ok: false })
  })
})

describe('errors', () => {
  test('launcher failures become internal errors carrying the message', async () => {
    const s = setup({}, (f) => (f.failStop = true))
    expect(errorOf(await command(s, 'stop', { tag: 'tag-1' }))).toEqual({ code: 'internal', detail: 'Error: tmux kill-session failed' })
  })

  test('a throwing dependency becomes an error result', async () => {
    const s = setup({
      sendToBridge: () => {
        throw new Error('socket gone')
      },
    })
    expect(errorOf(await command(s, 'inbound', { tag: 'tag-1', text: 'x' })).code).toBe('internal')
  })

  test('the file, handoff and sync commands answer not_implemented without their dependencies', async () => {
    const s = setup()
    const sha = 'a'.repeat(40)
    const cases: [string, unknown][] = [
      ['localWork', { path: '/x/demo' }],
      ['syncPrepare', { cwd: '/x/demo' }],
      ['syncApply', { path: '/x/demo', target: { sha, wip: true, refs: ['scherff/wip/mac/main'] } }],
      ['handoffPrepare', { sessionId: 'sid-1' }],
      ['handoffReceive', { sessionId: 'sid-1', targetPath: '/x/demo', git: {} }],
      ['filePut', { tag: 'tag-1', transferId: 't', name: 'a', offset: 0, data: '' }],
    ]
    for (const [name, args] of cases) {
      expect(errorOf(await command(s, name, args))).toEqual({ code: 'not_implemented', params: { command: name } })
    }
  })

  test('an undecodable command frame with a requestId is answered unknown command', async () => {
    const s = setup()
    s.hub.send({ type: 'command', requestId: 'bad1', name: 'format', args: {} } as never)
    s.hub.send({ type: 'command', requestId: 'bad2', name: 'stop', args: { tag: '' } } as never)
    s.hub.send({ type: 'command', name: 'stop', args: {} } as never)
    await ticks(5)
    const results = s.received.filter((m) => m.type === 'result')
    expect(results.map((r) => r.requestId)).toEqual(['bad1', 'bad2'])
    expect(results.every((r) => !r.ok && r.error.code === 'unknown_command')).toBe(true)
  })
})

describe('allowed directories', () => {
  test('launch and resume in an allowed folder that is gone say so and start nothing', async () => {
    const s = setup({}, (f) => {
      f.missing.add('/x/demo/gone')
    })
    const cwd = '/x/demo/gone'
    const missing = { code: 'cwd_missing' as const, params: { cwd } }
    expect(errorOf(await command(s, 'launch', { provider: 'claude', cwd }))).toEqual(missing)
    expect(errorOf(await command(s, 'resume', { provider: 'claude', cwd, sessionId: 'sid-old' }))).toEqual(missing)
    expect([...s.fakes.called('startNew'), ...s.fakes.called('resume')]).toEqual([])
  })

  test('launch, resume and handoff targets outside the favorite directories are refused', async () => {
    const root = realpathSync(shortDir())
    const fav = join(root, 'demo')
    mkdirSync(join(fav, 'sub'), { recursive: true })
    mkdirSync(join(root, 'secret'))
    symlinkSync(join(root, 'secret'), join(fav, 'escape'))
    const s = setup({ handoff: { git: () => Promise.resolve({ code: 0, out: '' }), configDir: () => root } }, (f) => {
      f.favorites = [{ label: 'demo', path: fav, repo: 'git@x:demo.git' }]
      f.stored['sid-term'] = join(root, 'secret')
    })
    const sid = '0f8fad5b-d9cb-469f-a165-70867728950e'
    done(await command(s, 'launch', { provider: 'claude', cwd: join(fav, 'sub') }))
    done(await command(s, 'launch', { provider: 'claude', cwd: fav }))
    for (const cwd of [join(root, 'secret'), join(fav, 'escape'), `${fav}/../secret`, `${fav}-other`, '/etc', 'relative/demo']) {
      expect(errorOf(await command(s, 'launch', { provider: 'claude', cwd }))).toEqual({ code: 'cwd_refused', params: { cwd } })
      expect(errorOf(await command(s, 'resume', { provider: 'claude', cwd, sessionId: 'sid-old' })).code).toBe('cwd_refused')
    }
    done(await command(s, 'resume', { provider: 'claude', cwd: join(root, 'secret'), sessionId: 'sid-term' }))
    const target = join(fav, 'escape')
    expect(errorOf(await command(s, 'handoffReceive', { sessionId: sid, targetPath: target, git: {}, check: true }))).toEqual({
      code: 'cwd_refused',
      params: { cwd: target },
    })
    done(await command(s, 'handoffReceive', { sessionId: sid, targetPath: fav, git: {}, check: true }))
    expect([...s.fakes.called('startNew'), ...s.fakes.called('resume')]).toEqual([
      ['startNew', join(fav, 'sub'), undefined, undefined],
      ['startNew', fav, undefined, undefined],
      ['resume', join(root, 'secret'), 'sid-term', undefined],
    ])
  })
})
