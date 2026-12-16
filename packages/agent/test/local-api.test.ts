import { afterEach, describe, expect, test } from 'bun:test'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { HOOK_TOKEN_HEADER, SessionTable, localEndpoint, startLocalApi } from '../src/index'
import { HOOK_TOKEN, baseEvents, openBridge, postJson, setupApi, stopApis, waitFor } from './support/local'
import { cleanupDirs, shortDir, tempDir, tempState } from './support/sessions'

afterEach(() => {
  stopApis()
  cleanupDirs()
})

describe('local api', () => {
  test('health', async () => {
    const { endpoint } = await setupApi()
    const r = await fetch(endpoint.healthUrl, { unix: endpoint.socketPath })
    expect(await r.text()).toBe('ok')
  })

  test('hello registers the session and reports the change', async () => {
    const { endpoint, table, changes } = await setupApi()
    await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    expect(table.get('t1')?.branch).toBe('main')
    expect(changes.at(-1)?.tag).toBe('t1')
  })

  test('hello passes the account and pane; a hello without an account means the default account', async () => {
    const { endpoint, table } = await setupApi()
    await openBridge(endpoint, 'acc1', undefined, { account: 'h2', pane: '%3' })
    await openBridge(endpoint, 'acc2')
    await waitFor(() => table.get('acc1') !== undefined && table.get('acc2') !== undefined)
    expect(table.get('acc1')).toMatchObject({ account: 'h2', pane: '%3' })
    expect(table.get('acc2')?.account).toBe('default')
  })

  test('closing the socket ends the session', async () => {
    const { endpoint, table, changes } = await setupApi()
    const { ws } = await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    ws.close()
    await waitFor(() => table.get('t1')?.status === 'ended')
    expect(table.get('t1')?.connected).toBe(false)
    expect(changes.at(-1)?.status).toBe('ended')
  })

  test('hook roundtrip keeps unknown fields for the handler', async () => {
    const seen: Record<string, unknown>[] = []
    const { endpoint, table } = await setupApi({
      onHook: (e) => {
        seen.push(e)
        return Promise.resolve(undefined)
      },
    })
    await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    table.markBusy('t1')
    const r = await postJson(endpoint, '/hook', { tag: 't1', hook_event_name: 'Stop', session_id: 's1', cwd: '/x/demo', last_assistant_message: 'done' })
    expect(await r.json()).toEqual({})
    expect(table.get('t1')?.status).toBe('idle')
    expect(seen[0]?.last_assistant_message).toBe('done')
  })

  test('a post shaped like another tool hook, without the agent token or with another one, is ignored while the real one is handled', async () => {
    const seen: unknown[] = []
    const { endpoint, table } = await setupApi({
      onHook: (e) => {
        seen.push(e)
        return Promise.resolve({ decision: 'block' })
      },
    })
    await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    table.markBusy('t1')
    const body = JSON.stringify({ tag: 't1', hook_event_name: 'Stop', session_id: 's1', cwd: '/x/demo' })
    const foreign = await fetch(endpoint.hookUrl, { method: 'POST', body, unix: endpoint.socketPath })
    expect(await foreign.json()).toEqual({})
    expect(seen).toEqual([])
    expect(table.get('t1')?.status).toBe('busy')
    const other = await fetch(endpoint.hookUrl, { method: 'POST', body, unix: endpoint.socketPath, headers: { [HOOK_TOKEN_HEADER]: 'another-checkout' } })
    expect(await other.json()).toEqual({})
    expect(seen).toEqual([])
    const real = await fetch(endpoint.hookUrl, { method: 'POST', body, unix: endpoint.socketPath, headers: { [HOOK_TOKEN_HEADER]: HOOK_TOKEN } })
    expect(await real.json()).toEqual({ decision: 'block' })
    expect(seen).toHaveLength(1)
  })

  test('hook returns the handler result', async () => {
    const { endpoint, table } = await setupApi({ onHook: () => Promise.resolve({ decision: 'block' }) })
    await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    const r = await postJson(endpoint, '/hook', { tag: 't1', hook_event_name: 'PreToolUse', session_id: 's1', cwd: '/x' })
    expect(await r.json()).toEqual({ decision: 'block' })
  })

  test('hook for an unknown tag is ignored', async () => {
    let called = false
    const { endpoint, table } = await setupApi({
      onHook: () => {
        called = true
        return Promise.resolve(undefined)
      },
    })
    const r = await postJson(endpoint, '/hook', { tag: 'nope', hook_event_name: 'Stop', session_id: 's1', cwd: '/x' })
    expect(await r.json()).toEqual({})
    expect(table.list()).toEqual([])
    expect(called).toBe(false)
  })

  test('malformed hook bodies and failing handlers return an empty object', async () => {
    const { endpoint, table } = await setupApi({ onHook: () => Promise.reject(new Error('boom')) })
    expect(await (await postJson(endpoint, '/hook', 'garbage')).json()).toEqual({})
    expect(await (await postJson(endpoint, '/hook', { tag: 't1' })).json()).toEqual({})
    await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    expect(await (await postJson(endpoint, '/hook', { tag: 't1', hook_event_name: 'Stop', session_id: 's', cwd: '/x' })).json()).toEqual({})
  })

  test('a slow hook is not cut off by the idle timeout', async () => {
    const { endpoint, table } = await setupApi({ onHook: () => Bun.sleep(1500).then(() => ({ ok: 1 })) })
    await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    const r = await postJson(endpoint, '/hook', { tag: 't1', hook_event_name: 'Stop', session_id: 's1', cwd: '/x' })
    expect(await r.json()).toEqual({ ok: 1 })
  })

  test('a hook with a foreign pid is ignored without reaching the handler', async () => {
    let calls = 0
    const { endpoint, table } = await setupApi({
      onHook: () => {
        calls++
        return Promise.resolve(undefined)
      },
    })
    await openBridge(endpoint, 't1', 100)
    await waitFor(() => table.get('t1')?.connected === true)
    const foreign = await postJson(endpoint, '/hook', { tag: 't1', pid: 200, hook_event_name: 'UserPromptSubmit', session_id: 'nested', cwd: '/x' })
    expect(await foreign.json()).toEqual({})
    expect(table.get('t1')?.sessionId).toBeUndefined()
    expect(calls).toBe(0)
    await postJson(endpoint, '/hook', { tag: 't1', pid: 100, hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: '/x' })
    expect(table.get('t1')?.status).toBe('busy')
    expect(calls).toBe(1)
  })

  test('a permission request is forwarded and the verdict delivered', async () => {
    const { endpoint, table, api, permissions } = await setupApi()
    const { ws, received } = await openBridge(endpoint, 't1')
    await waitFor(() => table.get('t1')?.connected === true)
    ws.send(JSON.stringify({ type: 'permission_request', request_id: 'r1', tool_name: 'Bash', description: 'd', input_preview: 'ls' }))
    await waitFor(() => permissions.length === 1)
    expect(permissions[0]).toEqual({ tag: 't1', request_id: 'r1' })
    expect(api.sendToBridge('t1', { type: 'verdict', request_id: 'r1', behavior: 'allow' })).toBe(true)
    await waitFor(() => received.length === 1)
    expect(received[0]).toEqual({ type: 'verdict', request_id: 'r1', behavior: 'allow' })
  })

  test('sendToBridge for an unknown tag returns false', async () => {
    const { api } = await setupApi()
    expect(api.sendToBridge('nope', { type: 'inbound', text: 'x' })).toBe(false)
  })
})

describe('local api sockets', () => {
  test('a second hello with the same tag and pid replaces the old socket', async () => {
    const { endpoint, table, api } = await setupApi()
    const a = await openBridge(endpoint, 't1', 100)
    await waitFor(() => table.get('t1')?.connected === true)
    const closed = new Promise<number>((ok) => {
      a.ws.onclose = (e) => {
        ok(e.code)
      }
    })
    const b = await openBridge(endpoint, 't1', 100)
    expect(await closed).toBe(1000)
    await Bun.sleep(50)
    expect(table.get('t1')?.connected).toBe(true)
    expect(table.get('t1')?.status).not.toBe('ended')
    api.sendToBridge('t1', { type: 'inbound', text: 'hi' })
    await waitFor(() => b.received.length === 1)
  })

  test('a nested hello with a different pid is rejected and the parent stays connected', async () => {
    const { endpoint, table, api } = await setupApi()
    const parent = await openBridge(endpoint, 't1', 100)
    await waitFor(() => table.get('t1')?.connected === true)
    let parentClosed = false
    parent.ws.onclose = () => {
      parentClosed = true
    }
    const nested = await openBridge(endpoint, 't1', 200)
    const code = await new Promise<number>((ok) => {
      nested.ws.onclose = (e) => {
        ok(e.code)
      }
    })
    expect(code).toBe(1008)
    await Bun.sleep(50)
    expect(parentClosed).toBe(false)
    expect(table.get('t1')?.pid).toBe(100)
    api.sendToBridge('t1', { type: 'inbound', text: 'hi' })
    await waitFor(() => parent.received.length === 1)
    expect(nested.received).toEqual([])
  })

  test('a first frame other than hello closes the socket', async () => {
    const { endpoint, table } = await setupApi()
    const ws = new WebSocket(endpoint.bridgeUrl)
    await new Promise((ok) => {
      ws.onopen = ok
    })
    const closed = new Promise<number>((ok) => {
      ws.onclose = (e) => {
        ok(e.code)
      }
    })
    ws.send(JSON.stringify({ type: 'permission_request', request_id: 'r', tool_name: 'x', description: '', input_preview: '' }))
    expect(await closed).toBe(1008)
    expect(table.list()).toEqual([])
  })

  test('a frame that is not a json object closes the socket', async () => {
    const { endpoint } = await setupApi()
    const ws = new WebSocket(endpoint.bridgeUrl)
    await new Promise((ok) => {
      ws.onopen = ok
    })
    const closed = new Promise<number>((ok) => {
      ws.onclose = (e) => {
        ok(e.code)
      }
    })
    ws.send('null')
    expect(await closed).toBe(1003)
  })

  test('a stale socket file is replaced on start', async () => {
    const a = await setupApi()
    a.api.stop()
    await Bun.write(a.endpoint.socketPath, '')
    const table = new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'p') })
    const api = await startLocalApi({ socketPath: a.endpoint.socketPath, table, events: baseEvents(), hookToken: HOOK_TOKEN })
    expect(await (await fetch(a.endpoint.healthUrl, { unix: a.endpoint.socketPath })).text()).toBe('ok')
    api.stop()
  })

  test('the socket and its directory are private', async () => {
    const { endpoint } = await setupApi()
    expect(statSync(join(endpoint.socketPath, '..')).mode & 0o777).toBe(0o700)
    expect(statSync(endpoint.socketPath).mode & 0o777).toBe(0o600)
  })

  test('a second start on a live socket rejects and leaves the first running', async () => {
    const { endpoint, table } = await setupApi()
    const second = startLocalApi({ socketPath: endpoint.socketPath, table, events: baseEvents(), hookToken: HOOK_TOKEN })
    const error = await second.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('already running')
    expect(await (await fetch(endpoint.healthUrl, { unix: endpoint.socketPath })).text()).toBe('ok')
  })

  test('starting creates a missing home directory privately', async () => {
    const root = shortDir()
    const endpoint = localEndpoint(join(root, 'home'))
    const table = new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'p') })
    const api = await startLocalApi({ socketPath: endpoint.socketPath, table, events: baseEvents(), hookToken: HOOK_TOKEN })
    expect(endpoint.socketPath.startsWith(join(root, 'home'))).toBe(true)
    expect(statSync(join(root, 'home')).mode & 0o777).toBe(0o700)
    api.stop()
  })
})
