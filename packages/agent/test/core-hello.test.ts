import { describe, expect, test } from 'bun:test'
import { PROTOCOL_VERSION } from '@scherff/protocol'
import { memoryTransportPair } from '@scherff/protocol'
import type { AgentToHub } from '@scherff/protocol'
import { command, first, hook, session, setup, tick } from './support/core'

describe('hello', () => {
  test('announce sends the protocol, machine, sessions, accounts and favorites', async () => {
    const { core, received, fakes } = setup()
    core.announce()
    await tick()
    const hello = first(received, 'hello')
    expect(hello.protocol).toBe(PROTOCOL_VERSION)
    expect(hello.machineId).toBe('mac')
    expect(hello.name).toBe('MacBook')
    expect(hello.sessions.map((s) => s.tag)).toEqual(['tag-1'])
    expect(hello.accounts).toEqual([
      { id: 'default', isDefault: true, email: 'a@x' },
      { id: 'h2', isDefault: false, dir: '/acc/h2', email: 'b@x' },
    ])
    expect(hello.favorites).toEqual(fakes.favorites)
  })

  test('a logged out account says so and an account without details stays bare', () => {
    const { core, fakes } = setup()
    fakes.accounts = [
      { id: 'default', isDefault: true, loggedIn: false },
      { id: 'h3', isDefault: false },
    ]
    expect(core.hello().accounts).toEqual([
      { id: 'default', isDefault: true, loggedIn: false },
      { id: 'h3', isDefault: false },
    ])
  })

  test('hello says hubConnections only when the agent can sync them', () => {
    expect(setup().core.hello().hubConnections).toBeUndefined()
    expect(setup().core.hello().connections).toBeUndefined()
    const connections = { apiOf: () => undefined, sweep: () => undefined }
    expect(setup({ connections }).core.hello().hubConnections).toBe(true)
    expect(setup({ connections }).core.hello().connections).toBe(true)
  })

  test('hello lists the connection kinds the agent can sync', () => {
    expect(setup().core.hello().connectionKinds).toBeUndefined()
    const connections = { apiOf: () => undefined, sweep: () => undefined }
    expect(setup({ connections }).core.hello().connectionKinds).toEqual(['anthropic', 'gemini', 'openai'])
  })

  test('every reconnect announces the current state and resends the last usage', async () => {
    const { core, received, pair, fakes } = setup()
    core.announce()
    core.onUsage([{ accountId: 'default', usage: { fiveHour: { utilization: 12 } } }])
    await tick()
    pair.agent.close()
    fakes.sessions = [session(), session({ tag: 'tag-2', sessionId: 'sid-2' })]
    fakes.accounts = [...fakes.accounts, { id: 'h3', isDefault: false }]
    core.onUsage([{ accountId: 'default' }])
    const next = memoryTransportPair()
    const again: AgentToHub[] = []
    next.hub.onMessage((m) => again.push(m))
    core.attach(next.agent)
    core.announce()
    await tick()
    expect(again.map((m) => m.type)).toEqual(['hello', 'usage'])
    const hello = first(again, 'hello')
    expect(hello.sessions.map((s) => s.tag)).toEqual(['tag-1', 'tag-2'])
    expect(hello.accounts.map((a) => a.id)).toEqual(['default', 'h2', 'h3'])
    expect(again[1]).toMatchObject({ entries: [{ accountId: 'default' }] })
    expect(received.filter((m) => m.type === 'hello')).toHaveLength(1)
  })

  test('every reconnect sends the link of an account login still waiting for its code again', async () => {
    const { core, received, fakes } = setup()
    core.announce()
    fakes.loginUrl = 'https://claude.ai/oauth/authorize?x=1'
    core.announce()
    await tick()
    expect(received.filter((m) => m.type === 'login')).toEqual([{ type: 'login', event: { kind: 'url', url: 'https://claude.ai/oauth/authorize?x=1' } }])
  })

  test('every reconnect sends the link of a provider login still waiting for its code again', () => {
    let resent = 0
    const providerLogins = { start: () => Promise.resolve(), submitCode: () => undefined, uses: () => false, resendAll: () => void (resent += 1) }
    const { core } = setup({ providerLogins })
    core.announce()
    core.announce()
    expect(resent).toBe(2)
  })

  test('hello carries open permission prompts until they are answered or closed', async () => {
    const s = setup()
    const { core } = s
    const perm = (id: string, tool = 'Bash') => ({ type: 'permission_request' as const, request_id: id, tool_name: tool, description: 'd', input_preview: 'p' })
    core.onPermissionRequest('tag-1', perm('p1'))
    core.onPermissionRequest('tag-1', perm('p2', 'Write'))
    core.onPermissionRequest('tag-2', perm('p3'))
    core.onPermissionRequest('tag-3', perm('p4'))
    const ids = () => core.hello().permissions?.map((p) => p.request.request_id)
    expect(ids()).toEqual(['p1', 'p2', 'p3', 'p4'])
    await command(s, 'verdict', { tag: 'tag-1', requestId: 'p1', behavior: 'allow' })
    await core.onHook(hook({ tag: 'tag-1', agent_id: 'sub', hook_event_name: 'PostToolUse', tool_name: 'Write' }))
    expect(ids()).toEqual(['p3', 'p4'])
    await core.onHook(hook({ tag: 'tag-2', hook_event_name: 'Stop', tool_name: undefined }))
    core.onBridgeChange(session({ tag: 'tag-3', connected: false, status: 'ended' }))
    expect(ids()).toEqual([])
  })

  test('an open permission is closed by a main PreToolUse, PostToolUse, UserPromptSubmit or Stop of its session only', async () => {
    const { core } = setup()
    const perm = { type: 'permission_request' as const, request_id: 'p1', tool_name: 'Bash', description: 'd', input_preview: 'p' }
    const open = () => core.hello().permissions?.length
    for (const name of ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop']) {
      core.onPermissionRequest('tag-1', perm)
      await core.onHook(hook({ tag: 'tag-2', hook_event_name: name, tool_name: undefined, tool_input: undefined }))
      expect(open()).toBe(1)
      await core.onHook(hook({ hook_event_name: name, tool_name: undefined, tool_input: undefined }))
      expect(open()).toBe(0)
    }
    core.onPermissionRequest('tag-1', perm)
    await core.onHook(hook({ hook_event_name: 'Notification', tool_name: undefined, tool_input: undefined }))
    await core.onHook(hook({ hook_event_name: 'Stop', agent_id: 'sub', tool_name: undefined, tool_input: undefined }))
    await core.onHook(hook({ hook_event_name: 'PostToolUse', agent_id: 'sub', tool_name: undefined, tool_input: undefined }))
    expect(open()).toBe(1)
  })

  test('announceFavorites sends the current favorites', async () => {
    const { core, received, fakes } = setup()
    core.announceFavorites()
    await tick()
    expect(first(received, 'favorites').favorites).toEqual(fakes.favorites)
  })

  test('onAccountsChanged sends the current account list and tells the owner', async () => {
    let told = 0
    const { core, received } = setup({ onAccountsChanged: () => void (told += 1) })
    core.onAccountsChanged()
    await tick()
    expect(first(received, 'accounts').accounts).toEqual([
      { id: 'default', isDefault: true, email: 'a@x' },
      { id: 'h2', isDefault: false, dir: '/acc/h2', email: 'b@x' },
    ])
    expect(told).toBe(1)
  })

  test('a throwing accounts listener is reported and does not break the send', async () => {
    const errors: unknown[] = []
    const { core, received } = setup({
      onAccountsChanged: () => {
        throw new Error('listener broke')
      },
      onError: (e) => errors.push(e),
    })
    core.onAccountsChanged()
    await tick()
    expect(received.map((m) => m.type)).toEqual(['accounts'])
    expect(errors).toHaveLength(1)
  })

  test('hello lists provider accounts and keeps the Claude accounts bare', () => {
    const entry = { provider: 'gemini', id: 'default', isDefault: true, loggedIn: true }
    const hello = setup({ providerAccounts: () => [entry] }).core.hello()
    expect(hello.providerAccounts).toEqual([entry])
    expect(hello.accounts.every((a) => !('provider' in a))).toBe(true)
    expect(setup().core.hello().providerAccounts).toBeUndefined()
  })

  test('onUsage splits Claude and provider entries and the split is resent on connect', async () => {
    const u1 = { fiveHour: { utilization: 1 } }
    const u2 = { limits: [{ id: 'g', window: 'weekly' as const, utilization: 2 }] }
    const { core, received } = setup()
    core.onUsage([
      { accountId: 'default', usage: u1 },
      { provider: 'gemini', accountId: 'default', usage: u2 },
    ])
    await tick()
    const expected = {
      type: 'usage' as const,
      entries: [{ accountId: 'default', usage: u1 }],
      providerEntries: [{ provider: 'gemini', accountId: 'default', usage: u2 }],
    }
    expect(received.at(-1)).toEqual(expected)
    core.onOpen()
    await tick()
    expect(received.at(-1)).toEqual(expected)
    core.onUsage([{ accountId: 'default', usage: u1 }])
    await tick()
    expect(received.at(-1)).toEqual({ type: 'usage', entries: [{ accountId: 'default', usage: u1 }] })
  })
})
