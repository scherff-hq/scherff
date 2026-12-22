import { describe, expect, test } from 'bun:test'
import { MAX_FRAME_BYTES } from '@scherff/protocol'
import { ASK_TIMEOUT_MS, MAX_BATCH_BYTES } from '../src/index'
import { first, frameBytes, hook, ofType, session, setup, tick } from './support/core'

const plain = { hook_event_name: 'UserPromptSubmit', tool_name: undefined, tool_input: undefined } as const

describe('session events', () => {
  test('plain hooks, permissions and bridge changes are forwarded without waiting', async () => {
    const { core, received } = setup()
    expect(await core.onHook(hook({ ...plain, prompt: 'hi' }))).toEqual({})
    core.onPermissionRequest('tag-1', { type: 'permission_request', request_id: 'p1', tool_name: 'Bash', description: 'ls', input_preview: 'ls' })
    core.onBridgeChange(session({ connected: false, status: 'ended' }))
    await tick()
    expect(received.map((m) => m.type === 'sessionEvent' && m.event.kind)).toEqual(['hook', 'permission', 'bridge'])
    const ev = first(received, 'sessionEvent').event
    expect(ev).toMatchObject({ kind: 'hook', hook: { prompt: 'hi' } })
    expect('hookId' in ev).toBe(false)
  })

  test('a bridge change says when the session was expected', async () => {
    const { core, received } = setup({ isExpected: (tag) => tag === 'tag-1' })
    core.onBridgeChange(session())
    core.onBridgeChange(session({ tag: 'tag-2' }))
    await tick()
    const events = ofType(received, 'sessionEvent').map((m) => m.event)
    expect(events[0]).toMatchObject({ kind: 'bridge', expected: true })
    expect('expected' in (events[1] ?? {})).toBe(false)
  })

  test('AskUserQuestion waits for the hub hookReply', async () => {
    const { core, received, hub } = setup()
    const pending = core.onHook(hook())
    await tick()
    expect(first(received, 'sessionEvent').event).toMatchObject({ kind: 'hook', hookId: 'id-1' })
    let settled = false
    void pending.then(() => (settled = true))
    await tick()
    expect(settled).toBe(false)
    hub.send({ type: 'hookReply', hookId: 'nope', response: { x: 1 } })
    await tick()
    expect(settled).toBe(false)
    const response = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } }
    hub.send({ type: 'hookReply', hookId: 'id-1', response })
    expect(await pending).toEqual(response)
  })

  test('a hookReply without a response means empty hook output', async () => {
    const { core, hub } = setup()
    const pending = core.onHook(hook())
    await tick()
    hub.send({ type: 'hookReply', hookId: 'id-1' })
    expect(await pending).toEqual({})
  })

  test('an unanswered AskUserQuestion resolves empty after the ask timeout and late replies are ignored', async () => {
    const { core, clock, hub } = setup()
    const pending = core.onHook(hook())
    let value: object | undefined
    void pending.then((v) => (value = v))
    clock.advance(ASK_TIMEOUT_MS - 1)
    await tick()
    expect(value).toBeUndefined()
    clock.advance(1)
    expect(await pending).toEqual({})
    hub.send({ type: 'hookReply', hookId: 'id-1', response: { late: true } })
    await tick()
    expect(clock.timers.size).toBe(0)
  })

  test('the agent waits shorter than the hook client so its answer still arrives', () => {
    expect(ASK_TIMEOUT_MS).toBe(585_000)
  })

  test('AskUserQuestion resolves empty right away when the hub is unreachable or the link drops', async () => {
    const { core, pair } = setup()
    const waiting = core.onHook(hook())
    await tick()
    pair.agent.close()
    expect(await waiting).toEqual({})
    expect(await core.onHook(hook())).toEqual({})
  })

  test('subagent AskUserQuestion is fire-and-forget', async () => {
    const { core, received } = setup()
    expect(await core.onHook(hook({ agent_id: 'sub' }))).toEqual({})
    await tick()
    expect('hookId' in first(received, 'sessionEvent').event).toBe(false)
  })

  test('Stop drains pending mirror events before forwarding the hook', async () => {
    const { core, received, fakes } = setup()
    fakes.drained = [{ kind: 'text', text: 'last words' }]
    await core.onHook(hook({ hook_event_name: 'Stop', tool_name: undefined, tool_input: undefined }))
    await tick()
    expect(received.map((m) => m.type)).toEqual(['mirror', 'sessionEvent'])
    expect(received[0]).toMatchObject({ tag: 'tag-1', events: [{ kind: 'text', text: 'last words' }] })
  })

  test('StopFailure drains pending mirror events before forwarding the hook', async () => {
    const { core, received, fakes } = setup()
    fakes.drained = [{ kind: 'text', text: 'API Error: 402' }]
    await core.onHook(hook({ hook_event_name: 'StopFailure', tool_name: undefined, tool_input: undefined }))
    await tick()
    expect(received.map((m) => m.type)).toEqual(['mirror', 'sessionEvent'])
  })

  test('a failing mirror drain is reported and the hook still goes out', async () => {
    const errors: unknown[] = []
    const { core, received } = setup({
      drainMirror: () => {
        throw new Error('drain broke')
      },
      onError: (e) => errors.push(e),
    })
    await core.onHook(hook({ hook_event_name: 'Stop', tool_name: undefined, tool_input: undefined }))
    await tick()
    expect(received.map((m) => m.type)).toEqual(['sessionEvent'])
    expect(errors).toHaveLength(1)
  })
})

describe('oversized frames', () => {
  test('an oversized tool_input is replaced so the hook still fits a frame', async () => {
    const { core, received } = setup()
    await core.onHook(hook({ tool_name: 'Write', tool_input: { content: 'x'.repeat(MAX_FRAME_BYTES * 2) } }))
    await tick()
    expect(received).toHaveLength(1)
    const ev = first(received, 'sessionEvent')
    expect(ev.event.kind === 'hook' && ev.event.hook.tool_input).toEqual({ type: 'scherff-omitted', bytes: MAX_FRAME_BYTES * 2 + 14 })
    expect(frameBytes(ev)).toBeLessThanOrEqual(MAX_BATCH_BYTES)
  })

  test('a hook over budget from extra fields keeps only the schema fields', async () => {
    const { core, received } = setup()
    const big = { content: 'r'.repeat(2 * 1024 * 1024) }
    await core.onHook({ ...hook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/x/a' } }), tool_response: big })
    await tick()
    expect(received).toHaveLength(1)
    const ev = first(received, 'sessionEvent')
    expect(frameBytes(ev)).toBeLessThanOrEqual(MAX_BATCH_BYTES)
    const sent = ev.event.kind === 'hook' ? (ev.event.hook as Record<string, unknown>) : {}
    expect(sent.tool_response).toBeUndefined()
    expect(sent).toMatchObject({ tag: 'tag-1', hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/x/a' } })
  })

  test('an oversized permission preview is truncated to fit', async () => {
    const { core, received } = setup()
    core.onPermissionRequest('tag-1', {
      type: 'permission_request',
      request_id: 'p1',
      tool_name: 'Write',
      description: 'w',
      input_preview: 'y'.repeat(MAX_FRAME_BYTES * 2),
    })
    await tick()
    expect(received).toHaveLength(1)
    expect(frameBytes(received[0])).toBeLessThanOrEqual(MAX_BATCH_BYTES)
  })

  test('a long resume recap is cut to a quarter of the budget each', async () => {
    const long = 'r'.repeat(MAX_BATCH_BYTES)
    const { core, received } = setup({ recap: () => ({ prompt: long, reply: long, images: 2 }) })
    await core.onHook(hook({ ...plain, hook_event_name: 'SessionStart', source: 'resume', transcript_path: '/t/sid-1.jsonl' }))
    await tick()
    const ev = first(received, 'sessionEvent')
    expect(frameBytes(ev)).toBeLessThanOrEqual(MAX_BATCH_BYTES)
    const recap = ev.event.kind === 'hook' ? ev.event.recap : undefined
    expect(recap?.prompt?.endsWith('…')).toBe(true)
    expect(recap?.reply?.endsWith('…')).toBe(true)
  })

  test('a recap is only read for a main resume start and a failing reader is reported', async () => {
    const reads: string[] = []
    const errors: unknown[] = []
    const { core, received } = setup({
      recap: (path) => {
        reads.push(path)
        if (path.includes('bad')) throw new Error('unreadable')
        return { prompt: 'p' }
      },
      onError: (e) => errors.push(e),
    })
    await core.onHook(hook({ ...plain, hook_event_name: 'SessionStart', source: 'startup', transcript_path: '/t/a.jsonl' }))
    await core.onHook(hook({ ...plain, hook_event_name: 'SessionStart', source: 'resume', agent_id: 'sub', transcript_path: '/t/a.jsonl' }))
    await core.onHook(hook({ ...plain, hook_event_name: 'SessionStart', source: 'resume', transcript_path: '/t/bad.jsonl' }))
    await core.onHook(hook({ ...plain, hook_event_name: 'SessionStart', source: 'resume', transcript_path: '/t/good.jsonl' }))
    await tick()
    expect(reads).toEqual(['/t/bad.jsonl', '/t/good.jsonl'])
    expect(errors).toHaveLength(1)
    const events = ofType(received, 'sessionEvent').map((m) => (m.event.kind === 'hook' ? m.event.recap : undefined))
    expect(events).toEqual([undefined, undefined, undefined, { prompt: 'p' }])
  })
})

describe('too long', () => {
  test('a too_long mirror event marks the session idle before it is forwarded', async () => {
    const { core, received, fakes } = setup()
    core.onMirror('tag-1', [{ kind: 'text', text: 'x' }])
    expect(fakes.called('idle')).toEqual([])
    core.onMirror('tag-1', [
      { kind: 'text', text: 'x' },
      { kind: 'too_long', id: 'l1' },
    ])
    await tick()
    expect(fakes.called('idle')).toEqual([['idle', 'tag-1']])
    expect(ofType(received, 'mirror').flatMap((m) => m.events.map((e) => e.kind))).toEqual(['text', 'text', 'too_long'])
  })

  test('a too_long event drained by a Stop also marks the session idle', async () => {
    const { core, fakes } = setup()
    fakes.drained = [{ kind: 'too_long', id: 'l1' }]
    await core.onHook(hook({ hook_event_name: 'Stop', tool_name: undefined, tool_input: undefined }))
    expect(fakes.called('idle')).toEqual([['idle', 'tag-1']])
  })
})

describe('session remote', () => {
  const gitFake = (remotes: Record<string, string>) => {
    const calls: { cwd: string; args: string[] }[] = []
    const git = (cwd: string, args: string[]) => {
      calls.push({ cwd, args })
      const url = remotes[cwd]
      return Promise.resolve(url === undefined ? { code: 2, out: 'no origin' } : { code: 0, out: `${url}\n` })
    }
    return { git, calls }
  }
  const withGit = (git: ReturnType<typeof gitFake>['git']) => ({ handoff: { git, configDir: () => '/c' } })

  test('hello and hook carry the remote after it resolved, and it is resolved once per cwd', async () => {
    const g = gitFake({ '/x/demo': 'git@github.com:o/demo.git' })
    const { core, received, fakes } = setup(withGit(g.git))
    expect(core.hello().sessions[0]?.remote).toBeUndefined()
    await tick()
    expect(core.hello().sessions[0]?.remote).toBe('git@github.com:o/demo.git')
    fakes.sessions = [session(), session({ tag: 'tag-2', sessionId: 'sid-2' })]
    await core.onHook(hook({ hook_event_name: 'SessionStart', tool_name: undefined }))
    await core.onHook(hook({ tag: 'tag-2', session_id: 'sid-2', hook_event_name: 'SessionStart', tool_name: undefined }))
    await tick()
    const events = ofType(received, 'sessionEvent').map((m) => m.event)
    const last = events.at(-1)
    expect(last?.kind === 'hook' && last.session?.remote).toBe('git@github.com:o/demo.git')
    expect(g.calls).toEqual([{ cwd: '/x/demo', args: ['remote', 'get-url', 'origin'] }])
  })

  test('a hook reply is never blocked on git and the resolved remote is pushed to the hub', async () => {
    let release: (r: { code: number; out: string }) => void = () => undefined
    const git = () => new Promise<{ code: number; out: string }>((r) => (release = r))
    const { core, received } = setup(withGit(git))
    await core.onHook(hook({ hook_event_name: 'SessionStart', tool_name: undefined }))
    release({ code: 0, out: 'https://github.com/o/demo\n' })
    await tick()
    const last = ofType(received, 'sessionEvent').at(-1)?.event
    expect(last?.kind).toBe('bridge')
    expect(last?.kind === 'bridge' && last.session.remote).toBe('https://github.com/o/demo')
  })

  test('no origin leaves the field empty and is not retried', async () => {
    const g = gitFake({})
    const { core } = setup(withGit(g.git))
    core.hello()
    await tick()
    core.hello()
    await tick()
    expect(core.hello().sessions[0]?.remote).toBeUndefined()
    expect(g.calls.length).toBe(1)
  })
})
