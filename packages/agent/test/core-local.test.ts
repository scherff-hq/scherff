import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { memoryTransportPair, type AgentToHub } from '@scherff/protocol'
import { AgentCore, SessionTable, localEndpoint, startLocalApi, type LocalApi } from '../src/index'
import { Fakes, ManualClock, command, done, ofType } from './support/core'
import { HOOK_TOKEN, openBridge, postJson, stopApis, waitFor } from './support/local'
import { cleanupDirs, shortDir, tempDir, tempState } from './support/sessions'

afterEach(() => {
  stopApis()
  cleanupDirs()
})

async function wired() {
  const dir = shortDir()
  const table = new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'p') })
  const fakes = new Fakes()
  const link: { api?: LocalApi } = {}
  const core = new AgentCore({
    ...fakes.deps(new ManualClock()),
    sessions: () => table.list(),
    storedCwd: (sid) => table.storedSession(sid)?.cwd,
    sendToBridge: (tag, msg) => link.api?.sendToBridge(tag, msg) ?? false,
    markBusy: (tag) => {
      table.markBusy(tag)
    },
  })
  const endpoint = localEndpoint(dir)
  const api = await startLocalApi({
    socketPath: endpoint.socketPath,
    table,
    hookToken: HOOK_TOKEN,
    events: {
      onHook: (ev) => core.onHook(ev),
      onPermissionRequest: (tag, req) => {
        core.onPermissionRequest(tag, req)
      },
      onBridgeChange: (s) => {
        core.onBridgeChange(s)
      },
      onSync: (req) => core.terminalSync(req.cwd),
    },
  })
  link.api = api
  const pair = memoryTransportPair()
  const received: AgentToHub[] = []
  pair.hub.onMessage((m) => {
    received.push(m)
  })
  core.attach(pair.agent)
  return {
    core,
    table,
    endpoint,
    received,
    hub: pair.hub,
    stop: () => {
      api.stop()
    },
  }
}

describe('the core behind the local API', () => {
  test('a hook with a foreign pid never reaches the hub and the owner pid does', async () => {
    const w = await wired()
    await openBridge(w.endpoint, 't1', 100)
    await waitFor(() => w.received.some((m) => m.type === 'sessionEvent'))
    const before = w.received.length
    await postJson(w.endpoint, '/hook', { tag: 't1', pid: 200, hook_event_name: 'UserPromptSubmit', session_id: 'nested', cwd: '/x', prompt: 'nested' })
    await postJson(w.endpoint, '/hook', { tag: 't1', hook_event_name: 'UserPromptSubmit', session_id: 'nopid', cwd: '/x', prompt: 'no pid' })
    expect(w.received.length).toBe(before)
    await postJson(w.endpoint, '/hook', { tag: 't1', pid: 100, hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: '/x', prompt: 'owner' })
    await waitFor(() => w.received.length > before)
    const hooks = ofType(w.received, 'sessionEvent').flatMap((m) => (m.event.kind === 'hook' ? [m.event.hook.prompt] : []))
    expect(hooks).toEqual(['owner'])
    w.stop()
  })

  test('an inbound command reaches the real bridge and marks the session busy', async () => {
    const w = await wired()
    const bridge = await openBridge(w.endpoint, 't1', 100)
    await waitFor(() => w.table.get('t1') !== undefined)
    done(await command(w, 'inbound', { tag: 't1', text: 'hello' }))
    await waitFor(() => bridge.received.length > 0)
    expect(bridge.received[0]).toEqual({ type: 'inbound', text: 'hello' })
    expect(w.table.get('t1')?.status).toBe('busy')
    w.stop()
  })

  test('a bridge hello, a permission request and a bridge close show up on the hub in order', async () => {
    const w = await wired()
    const bridge = await openBridge(w.endpoint, 't1', 100)
    await waitFor(() => w.received.length > 0)
    bridge.ws.send(JSON.stringify({ type: 'permission_request', request_id: 'p1', tool_name: 'Bash', description: 'd', input_preview: 'ls' }))
    await waitFor(() => w.received.some((m) => m.type === 'sessionEvent' && m.event.kind === 'permission'))
    expect(w.core.hello().permissions?.map((p) => p.request.request_id)).toEqual(['p1'])
    bridge.ws.close()
    await waitFor(() => ofType(w.received, 'sessionEvent').filter((m) => m.event.kind === 'bridge').length >= 2)
    expect(w.core.hello().permissions).toEqual([])
    w.stop()
  })
})
