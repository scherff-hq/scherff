import { expect } from 'bun:test'
import { permissionDataSchema } from '../../src/interact/interaction-store'
import { noop, until } from '../support/helpers'
import { SID_A, SID_B } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { dropped, interactRig, noticeCodes, PANE, permissionBlock, permissionRequest, settle, started } from './support'
import type { InteractRig } from './support'

const verdict = (r: InteractRig, permissionId: string, v: 'allow' | 'deny') =>
  r.interactions.actions['permission.verdict']?.({ type: 'permission.verdict', permissionId, verdict: v })

const request = async (r: InteractRig, key: string, over = permissionRequest()) => {
  await r.flow.onPermission(r.session(key), over)
  await settle(r)
}

const permissionHook = (
  r: InteractRig,
  name: string,
  tool: string,
  input?: unknown,
  extra: Record<string, unknown> = {},
  status: 'busy' | 'awaiting_permission' = 'busy',
) =>
  r.hook(
    'mac',
    't1',
    name,
    { tool_name: tool, ...(input === undefined ? {} : { tool_input: input }), ...extra },
    snap('t1', { sessionId: SID_A, status, pane: PANE }),
  )

const stateOf = async (r: InteractRig, key = 't1@mac', index = 0) => (await permissionBlock(r, key, index)).state

eachStore('a request posts one permission message with allow and deny buttons, loud only in away mode', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  const [message] = await r.all('t1@mac')
  const block = await permissionBlock(r, 't1@mac')
  expect(message?.blocks).toEqual([{ type: 'permission', permissionId: block.permissionId, tool: 'Bash', description: 'run', preview: 'ls', state: 'open' }])
  expect(message?.notify).toBe(false)
  expect(message?.author).toEqual({ kind: 'session' })
  expect(message?.actions.map((row) => row.map((b) => b.label))).toEqual([[{ code: 'button_allow' }, { code: 'button_deny' }]])
  expect(message?.actions[0]?.map((b) => b.action)).toEqual([
    { type: 'permission.verdict', permissionId: block.permissionId, verdict: 'allow' },
    { type: 'permission.verdict', permissionId: block.permissionId, verdict: 'deny' },
  ])
  await r.store.settings.setMode('away')
  await request(r, 't1@mac', permissionRequest('r2'))
  expect((await r.all('t1@mac')).map((m) => m.notify)).toEqual([false, true])
})

eachStore('an allow verdict reaches the agent once, marks the message and the session busy, and a second tap is stale', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await verdict(r, permissionId, 'allow')).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r1', behavior: 'allow' } }])
  const [message] = await r.all('t1@mac')
  expect(message?.blocks[0]).toMatchObject({ state: 'allowed', note: 'allowed' })
  expect(message?.actions).toEqual([])
  expect(r.session('t1@mac').status).toBe('busy')
  expect(await verdict(r, permissionId, 'deny')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toHaveLength(1)
})

eachStore('a deny verdict is sent as deny and shown as denied', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('zzzzz'))
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await verdict(r, permissionId, 'deny')).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')[0]?.args).toEqual({ tag: 't1', requestId: 'zzzzz', behavior: 'deny' })
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'denied', note: 'denied' })
})

eachStore('a long input preview is clipped to 3000 characters', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r1', { input_preview: 'x'.repeat(5000) }))
  expect((await permissionBlock(r, 't1@mac')).preview).toHaveLength(3000)
})

eachStore('a failed verdict leaves the permission open for another tap', async (env) => {
  let fail = true
  const r = await started(env, snap('t1', { sessionId: SID_A, pane: PANE }), {
    verdict: () => {
      if (fail) throw new Error('boom')
      return undefined
    },
  })
  await request(r, 't1@mac')
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await verdict(r, permissionId, 'allow')).toEqual({ ok: false, code: 'internal' })
  expect(await stateOf(r)).toBe('open')
  expect((await r.all('t1@mac'))[0]?.actions).toHaveLength(1)
  expect(r.session('t1@mac').status).toBe('idle')
  fail = false
  expect(await verdict(r, permissionId, 'allow')).toEqual({ ok: true })
  expect(await stateOf(r)).toBe('allowed')
})

eachStore('a new request supersedes the open one and the old buttons go stale', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('aaaaa'))
  const first = await permissionBlock(r, 't1@mac')
  await request(r, 't1@mac', permissionRequest('bbbbb'))
  expect(await permissionBlock(r, 't1@mac', 0)).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
  expect((await r.all('t1@mac'))[0]?.actions).toEqual([])
  expect(await verdict(r, first.permissionId, 'allow')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await stateOf(r, 't1@mac', 1)).toBe('open')
})

eachStore('the same request again is not posted twice', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  await request(r, 't1@mac')
  expect(await r.all('t1@mac')).toHaveLength(1)
  expect(await stateOf(r)).toBe('open')
})

const answeredAtTerminal = async (env: Parameters<typeof started>[0], hookFirst: boolean) => {
  const r = await started(env)
  if (hookFirst) await permissionHook(r, 'PermissionRequest', 'Bash', undefined, {}, 'awaiting_permission')
  await request(r, 't1@mac')
  if (!hookFirst) await permissionHook(r, 'PermissionRequest', 'Bash', undefined, {}, 'awaiting_permission')
  const { permissionId } = await permissionBlock(r, 't1@mac')
  await permissionHook(r, 'Notification', 'Bash')
  await settle(r)
  expect(await stateOf(r)).toBe('open')
  await permissionHook(r, 'PostToolUse', 'Bash')
  await settle(r)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
  expect(await verdict(r, permissionId, 'allow')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toEqual([])
}

eachStore('a permission answered at the terminal closes when the same call finishes (hook after the request)', (env) => answeredAtTerminal(env, false))

eachStore('a permission answered at the terminal closes when the same call finishes (hook before the request)', (env) => answeredAtTerminal(env, true))

eachStore('parallel calls of the same tool do not close a permission that is still asked in the terminal', async (env) => {
  const r = await started(env)
  const asked = { file_path: '/Users/e/Downloads/a.jpg' }
  await permissionHook(r, 'PreToolUse', 'Read', asked)
  await permissionHook(r, 'PreToolUse', 'Read', { file_path: '/x/b.jpg' })
  await permissionHook(r, 'PermissionRequest', 'Read', asked, {}, 'awaiting_permission')
  await request(r, 't1@mac', permissionRequest('r1', { tool_name: 'Read' }))
  await permissionHook(r, 'PostToolUse', 'Read', { file_path: '/x/b.jpg' })
  await permissionHook(r, 'PreToolUse', 'Read', { file_path: '/x/c.jpg' })
  await permissionHook(r, 'PostToolUse', 'Read', { file_path: '/x/c.jpg' })
  await settle(r)
  expect(await stateOf(r)).toBe('open')
  await permissionHook(r, 'PostToolUse', 'Read', asked)
  await settle(r)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
})

eachStore('a permission denied in the terminal closes when the turn ends', async (env) => {
  const r = await started(env)
  await permissionHook(r, 'PermissionRequest', 'Read', { file_path: '/a' }, {}, 'awaiting_permission')
  await request(r, 't1@mac', permissionRequest('r1', { tool_name: 'Read' }))
  await permissionHook(r, 'PreToolUse', 'Bash', { command: 'ls' })
  await settle(r)
  expect(await stateOf(r)).toBe('open')
  await r.hook('mac', 't1', 'Stop', {}, snap('t1', { sessionId: SID_A, pane: PANE }))
  await settle(r)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
})

eachStore('a permission denied in the terminal closes when the turn fails', async (env) => {
  const r = await started(env)
  await permissionHook(r, 'PermissionRequest', 'Read', { file_path: '/a' }, {}, 'awaiting_permission')
  await request(r, 't1@mac', permissionRequest('r1', { tool_name: 'Read' }))
  await permissionHook(r, 'PreToolUse', 'Bash', { command: 'ls' })
  await settle(r)
  expect(await stateOf(r)).toBe('open')
  await r.hook('mac', 't1', 'StopFailure', {}, snap('t1', { sessionId: SID_A, pane: PANE }))
  await settle(r)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
})

eachStore('a user prompt closes an open permission', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  await r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'go' }, snap('t1', { sessionId: SID_A, status: 'busy', pane: PANE }))
  await settle(r)
  expect(await stateOf(r)).toBe('closed')
})

eachStore('subagent hooks do not close a permission, but the same finished call of a subagent does', async (env) => {
  const r = await started(env)
  await permissionHook(r, 'PermissionRequest', 'Bash', { command: 'ls' }, { agent_id: 'a1' }, 'awaiting_permission')
  await request(r, 't1@mac')
  await permissionHook(r, 'PreToolUse', 'Read', undefined, { agent_id: 'a1' })
  await permissionHook(r, 'PostToolUse', 'Read', undefined, { agent_id: 'a1' })
  await permissionHook(r, 'Stop', 'Bash', undefined, { agent_id: 'a1' })
  await permissionHook(r, 'PostToolUse', 'Bash', { command: 'pwd' }, { agent_id: 'a2' })
  await settle(r)
  expect(await stateOf(r)).toBe('open')
  const status = r.session('t1@mac').status
  await permissionHook(r, 'PostToolUse', 'Bash', { command: 'ls' }, { agent_id: 'a1' })
  await settle(r)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
  expect(r.session('t1@mac').status).toBe(status)
})

eachStore('a permission closed while its message is still being posted still shows the note', async (env) => {
  const r = await started(env)
  await permissionHook(r, 'PermissionRequest', 'Bash', undefined, {}, 'awaiting_permission')
  const create = r.records.createMessage.bind(r.records)
  let release: () => void = noop
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  r.records.createMessage = async (input) => {
    if (input.blocks[0]?.type === 'permission') await gate
    return create(input)
  }
  const posting = r.flow.onPermission(r.session('t1@mac'), permissionRequest())
  await until(async () => (await r.store.interactions.all()).length === 1)
  const closing = permissionHook(r, 'PostToolUse', 'Bash')
  await new Promise((resolve) => setTimeout(resolve, 30))
  release()
  await Promise.all([posting, closing])
  await settle(r)
  const messages = await r.all('t1@mac')
  expect(messages).toHaveLength(1)
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'answered_in_terminal' })
  expect(messages[0]?.actions).toEqual([])
})

eachStore('the same request id on two machines is answered only where it was tapped', async (env) => {
  const r = await interactRig(env, {
    machines: [
      { id: 'mac', name: 'MacBook' },
      { id: 'srv', name: 'Server' },
    ],
  })
  await r.start('mac', [snap('t1', { sessionId: SID_A, pane: PANE })])
  await r.start('srv', [snap('t1', { sessionId: SID_B, pane: PANE })])
  await r.flow.onPermission(r.session('t1@mac'), permissionRequest('r1'))
  await r.flow.onPermission(r.session('t1@srv'), permissionRequest('r1'))
  await settle(r)
  const server = await permissionBlock(r, 't1@srv')
  const mac = await permissionBlock(r, 't1@mac')
  expect(server.permissionId).not.toBe(mac.permissionId)
  expect(await verdict(r, server.permissionId, 'allow')).toEqual({ ok: true })
  expect(r.commands('srv', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r1', behavior: 'allow' } }])
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await stateOf(r, 't1@mac')).toBe('open')
  expect(await stateOf(r, 't1@srv')).toBe('allowed')
})

eachStore('hello permissions are posted once however often the machine reconnects', async (env) => {
  const r = await interactRig(env)
  const sessions = [snap('t1', { sessionId: SID_A, pane: PANE, status: 'awaiting_permission' })]
  const over = { permissions: [{ tag: 't1', request: permissionRequest('r7') }] }
  r.connect('mac', sessions, over, { verdict: () => undefined })
  await until(async () => r.directory.get('t1@mac')?.conversationId !== undefined && (await r.all('t1@mac')).length === 1)
  await settle(r)
  r.connect('mac', sessions, over, { verdict: () => undefined })
  await until(() => r.links.isOnline('mac'))
  await settle(r)
  expect(await r.all('t1@mac')).toHaveLength(1)
  expect(await stateOf(r)).toBe('open')
})

eachStore('a dropped machine closes its permission with the connection note and re-posts it on return', async (env) => {
  const r = await interactRig(env)
  const sessions = [snap('t1', { sessionId: SID_A, pane: PANE, status: 'awaiting_permission' })]
  const over = { permissions: [{ tag: 't1', request: permissionRequest('r7') }] }
  r.connect('mac', sessions, over, { verdict: () => undefined })
  await until(async () => r.directory.get('t1@mac')?.conversationId !== undefined && (await r.all('t1@mac')).length === 1)
  await dropped(r)
  await until(async () => (await stateOf(r)) === 'closed')
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'machine_gone' })
  r.connect('mac', sessions, over, { verdict: () => undefined })
  await until(async () => (await r.all('t1@mac')).length === 2)
  await settle(r)
  expect(await stateOf(r, 't1@mac', 1)).toBe('open')
})

eachStore('a session that ends closes its permission', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t1', { sessionId: SID_A, status: 'ended', connected: false }) } })
  await until(async () => (await stateOf(r)) === 'closed')
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ note: 'session_ended' })
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
})

eachStore('a permission request on the wire reaches the conversation', async (env) => {
  const r = await started(env)
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'permission', tag: 't1', request: permissionRequest('w1') } })
  await until(async () => (await r.all('t1@mac')).length === 1)
  expect(await stateOf(r)).toBe('open')
})

eachStore('a permission request that follows its bridge event waits until the session is attached to its conversation', async (env) => {
  const r = await interactRig(env)
  await r.start('mac', [])
  const { conversations } = r.store
  const bind = conversations.bindTag.bind(conversations)
  conversations.bindTag = async (...args) => {
    await Bun.sleep(150)
    return bind(...args)
  }
  const agent = r.agents.mac
  agent?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t1', { sessionId: SID_A, pane: PANE }) } })
  agent?.send({ type: 'sessionEvent', event: { kind: 'permission', tag: 't1', request: permissionRequest('w1') } })
  await until(() => r.directory.get('t1@mac')?.conversationId !== undefined)
  await settle(r)
  expect(await r.all('t1@mac')).toHaveLength(1)
  expect(await stateOf(r)).toBe('open')
})

const ALLOW = { optionId: 'a1', name: 'Allow', kind: 'allow_once' } as const
const ALWAYS = { optionId: 'a2', name: 'Allow for this session', kind: 'allow_always' } as const
const REJECT = { optionId: 'r1', name: 'Reject', kind: 'reject_once' } as const
const NEVER = { optionId: 'r2', name: 'Never', kind: 'reject_always' } as const

const choose = (r: InteractRig, permissionId: string, optionId: string) =>
  r.interactions.actions['permission.choose']?.({ type: 'permission.choose', permissionId, optionId })

eachStore('provider options become one button each for allow once and reject once only, in the order the agent sent them', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r1', { options: [REJECT, ALWAYS, ALLOW, NEVER] }))
  const [message] = await r.all('t1@mac')
  const block = await permissionBlock(r, 't1@mac')
  expect(message?.actions.map((row) => row.map((b) => b.label))).toEqual([[{ text: 'Reject' }, { text: 'Allow' }, { code: 'button_always_accept' }]])
  expect(message?.actions[0]?.map((b) => b.action)).toEqual([
    { type: 'permission.choose', permissionId: block.permissionId, optionId: 'r1' },
    { type: 'permission.choose', permissionId: block.permissionId, optionId: 'a1' },
    { type: 'permission.always', permissionId: block.permissionId },
  ])
  expect(block.options).toEqual([REJECT, ALLOW])
  const [stored] = await r.store.interactions.all()
  const data = permissionDataSchema.parse(JSON.parse(stored?.data ?? '{}'))
  expect(data.options).toEqual([REJECT, ALWAYS, ALLOW, NEVER])
})

eachStore('a request without allow once never shows Allow, only Deny, and Deny is sent without an option', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r1', { options: [ALWAYS, NEVER] }))
  const [message] = await r.all('t1@mac')
  expect(message?.actions.map((row) => row.map((b) => b.label))).toEqual([[{ code: 'button_deny' }]])
  expect((await permissionBlock(r, 't1@mac')).options).toBeUndefined()
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await verdict(r, permissionId, 'allow')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await verdict(r, permissionId, 'deny')).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r1', behavior: 'deny' } }])
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'denied' })
})

eachStore('a request with allow once but no reject once shows its option and a Deny button', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r1', { options: [ALLOW, ALWAYS] }))
  const [message] = await r.all('t1@mac')
  expect(message?.actions.map((row) => row.map((b) => b.label))).toEqual([[{ text: 'Allow' }, { code: 'button_deny' }, { code: 'button_always_accept' }]])
})

eachStore('choosing an option sends its id with the behavior of its kind, shows the option name, and a second tap is stale', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r9', { options: [ALLOW, REJECT] }))
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await choose(r, permissionId, 'r1')).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')).toEqual([{ name: 'verdict', args: { tag: 't1', requestId: 'r9', behavior: 'deny', optionId: 'r1' } }])
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'denied', chosen: 'Reject' })
  expect((await r.all('t1@mac'))[0]?.actions).toEqual([])
  expect(r.session('t1@mac').status).toBe('busy')
  expect(await choose(r, permissionId, 'a1')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toHaveLength(1)
})

eachStore('an allow once option sends allow and marks the block allowed', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r9', { options: [ALLOW, REJECT] }))
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await choose(r, permissionId, 'a1')).toEqual({ ok: true })
  expect(r.commands('mac', 'verdict')[0]?.args).toEqual({ tag: 't1', requestId: 'r9', behavior: 'allow', optionId: 'a1' })
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'allowed', chosen: 'Allow' })
})

eachStore('an option that is hidden or unknown is stale and nothing is sent', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r9', { options: [ALLOW, ALWAYS, REJECT] }))
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await choose(r, permissionId, 'a2')).toEqual({ ok: false, code: 'action_stale' })
  expect(await choose(r, permissionId, 'nope')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toEqual([])
  expect(await stateOf(r)).toBe('open')
})

eachStore('a plain verdict on a permission that carries options is stale and the Claude verdict path stays as before', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r9', { options: [ALLOW, REJECT] }))
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await verdict(r, permissionId, 'allow')).toEqual({ ok: false, code: 'action_stale' })
  expect(r.commands('mac', 'verdict')).toEqual([])
})

eachStore('choosing on a permission without options is stale', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac')
  const { permissionId } = await permissionBlock(r, 't1@mac')
  expect(await choose(r, permissionId, 'a1')).toEqual({ ok: false, code: 'action_stale' })
  expect(await choose(r, 'missing', 'a1')).toEqual({ ok: false, code: 'action_stale' })
})

eachStore('closing the session while a permission with options is open tells the agent to close and closes the block', async (env) => {
  const r = await started(env)
  await request(r, 't1@mac', permissionRequest('r9', { options: [ALLOW, REJECT] }))
  const conversationId = r.conversation('t1@mac')
  await r.input.actions['session.close']?.({ type: 'session.close', conversationId, confirm: true })
  expect(r.commands('mac', 'close')).toEqual([{ name: 'close', args: { tag: 't1', pane: PANE } }])
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t1', { sessionId: SID_A, status: 'ended', connected: false }) } })
  await until(async () => (await stateOf(r)) === 'closed')
  expect(await permissionBlock(r, 't1@mac')).toMatchObject({ state: 'closed', note: 'session_ended' })
  expect((await r.all('t1@mac'))[0]?.actions).toEqual([])
})

eachStore('an agent that asks for two things at once keeps both cards open, and each answer reaches it', async (env) => {
  const r = await started(env)
  const options = [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' as const }]
  await request(r, 't1@mac', { ...permissionRequest('r1'), options })
  await request(r, 't1@mac', { ...permissionRequest('r2'), options })
  expect([await stateOf(r), await stateOf(r, 't1@mac', 1)]).toEqual(['open', 'open'])
  for (const index of [0, 1]) {
    const { permissionId } = await permissionBlock(r, 't1@mac', index)
    expect(await r.interactions.actions['permission.choose']?.({ type: 'permission.choose', permissionId, optionId: 'allow' })).toEqual({ ok: true })
  }
  expect(r.commands('mac', 'verdict').map((c) => (c.args as { requestId: string }).requestId)).toEqual(['r1', 'r2'])
})
