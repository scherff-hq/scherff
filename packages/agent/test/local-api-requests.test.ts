import { afterEach, describe, expect, test } from 'bun:test'
import { openBridge, postJson, setupApi, stopApis, waitFor } from './support/local'
import { cleanupDirs, noop } from './support/sessions'

afterEach(() => {
  stopApis()
  cleanupDirs()
})

describe('POST /trust', () => {
  test('relays the answer and aborts the handler when the client goes away', async () => {
    let signal: AbortSignal | undefined
    let release: (v: boolean | undefined) => void = noop
    const { endpoint } = await setupApi({
      onTrust: (cwd, s) => {
        signal = s
        return cwd === '/x/yes'
          ? Promise.resolve(true)
          : new Promise((r) => {
              release = r
            })
      },
    })
    const yes = await postJson(endpoint, '/trust', { cwd: '/x/yes' })
    expect(await yes.json()).toEqual({ trust: true })
    const ctrl = new AbortController()
    const pending = fetch('http://localhost/trust', {
      method: 'POST',
      body: JSON.stringify({ cwd: '/x/wait' }),
      unix: endpoint.socketPath,
      signal: ctrl.signal,
    }).catch(() => 'aborted')
    await Bun.sleep(50)
    ctrl.abort()
    expect(await pending).toBe('aborted')
    await Bun.sleep(50)
    expect(signal?.aborted).toBe(true)
    release(undefined)
  })

  test('answers an empty object without a handler or with a bad body', async () => {
    const bare = await setupApi()
    expect(await (await postJson(bare.endpoint, '/trust', { cwd: '/x' })).json()).toEqual({})
    const withHandler = await setupApi({ onTrust: () => Promise.resolve(false) })
    expect(await (await postJson(withHandler.endpoint, '/trust', 'nope')).json()).toEqual({})
    expect(await (await postJson(withHandler.endpoint, '/trust', { cwd: '' })).json()).toEqual({})
    expect(await (await postJson(withHandler.endpoint, '/trust', { cwd: '/x' })).json()).toEqual({ trust: false })
  })
})

describe('send_file and handoff over the bridge socket', () => {
  test('send_file reaches onSendFile with its tag and the result goes back to that bridge', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onSendFile: (tag, path, caption) => {
        seen.push({ tag, path, caption })
        return Promise.resolve({ ok: false, error: 'internal' })
      },
    })
    const b = await openBridge(endpoint, 't9', 5)
    await Bun.sleep(30)
    b.ws.send(JSON.stringify({ type: 'send_file', id: 'q1', path: '/x/a.png', caption: 'c' }))
    await waitFor(() => b.received.length === 1)
    expect(seen).toEqual([{ tag: 't9', path: '/x/a.png', caption: 'c' }])
    expect(b.received).toContainEqual({ type: 'send_file_result', id: 'q1', ok: false, error: 'internal' })
    b.ws.close()
  })

  test('send_file without a handler or with a throwing handler fails with a code', async () => {
    const bare = await setupApi()
    const a = await openBridge(bare.endpoint, 't1', 5)
    await Bun.sleep(30)
    a.ws.send(JSON.stringify({ type: 'send_file', id: 'q1', path: '/x/a.png' }))
    await waitFor(() => a.received.length === 1)
    expect(a.received[0]).toEqual({ type: 'send_file_result', id: 'q1', ok: false, error: 'not_implemented' })
    const failing = await setupApi({ onSendFile: () => Promise.reject(new Error('boom')) })
    const b = await openBridge(failing.endpoint, 't2', 6)
    await Bun.sleep(30)
    b.ws.send(JSON.stringify({ type: 'send_file', id: 'q2', path: '/x/a.png' }))
    await waitFor(() => b.received.length === 1)
    expect(b.received[0]).toEqual({ type: 'send_file_result', id: 'q2', ok: false, error: 'internal' })
  })

  test('handoff answers not_implemented without onHandoff', async () => {
    const { endpoint } = await setupApi()
    const b = await openBridge(endpoint, 't9', 7)
    await Bun.sleep(30)
    b.ws.send(JSON.stringify({ type: 'handoff', id: 'h1', notePath: '/x/n.md' }))
    await waitFor(() => b.received.length === 1)
    expect(b.received).toContainEqual({ type: 'handoff_result', id: 'h1', ok: false, error: 'not_implemented' })
    b.ws.close()
  })

  test('handoff routes to onHandoff with the tag and replies', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onHandoff: (tag, notePath) => {
        seen.push({ tag, notePath })
        return Promise.resolve({ ok: true, title: 'w 2' })
      },
    })
    const b = await openBridge(endpoint, 't9', 7)
    await Bun.sleep(30)
    b.ws.send(JSON.stringify({ type: 'handoff', id: 'h2', notePath: '/x/n.md' }))
    await waitFor(() => b.received.length === 1)
    expect(seen).toEqual([{ tag: 't9', notePath: '/x/n.md' }])
    expect(b.received).toContainEqual({ type: 'handoff_result', id: 'h2', ok: true, title: 'w 2' })
    b.ws.close()
  })

  test('a result for a replaced socket is not sent to the new one', async () => {
    let release: (r: { ok: boolean }) => void = noop
    const { endpoint } = await setupApi({
      onSendFile: () =>
        new Promise((r) => {
          release = r
        }),
    })
    const a = await openBridge(endpoint, 't1', 5)
    await Bun.sleep(30)
    a.ws.send(JSON.stringify({ type: 'send_file', id: 'q1', path: '/x/a.png' }))
    await Bun.sleep(30)
    const b = await openBridge(endpoint, 't1', 5)
    await Bun.sleep(50)
    release({ ok: true })
    await Bun.sleep(50)
    expect(b.received).toEqual([])
  })
})

describe('GET /sessions', () => {
  test('returns the listing from the agent, or an empty list without one', async () => {
    const listing = [{ tag: 't1', title: 'feat · demo', cwd: '/x/demo', status: 'idle' as const, connected: true, pane: '%1' }]
    const { endpoint } = await setupApi({ listSessions: () => listing })
    expect(await (await fetch('http://localhost/sessions', { unix: endpoint.socketPath })).json()).toEqual(listing)
    const bare = await setupApi()
    expect(await (await fetch('http://localhost/sessions', { unix: bare.endpoint.socketPath })).json()).toEqual([])
  })
})

describe('POST /sync', () => {
  test('forwards cwd, choice and token and relays the reply', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onSync: (req) => {
        seen.push(req)
        return Promise.resolve(req.choice ? { notices: [{ code: 'sync_pulled' as const }] } : { choice: { name: 'mac', token: 't1' } })
      },
    })
    const first = await postJson(endpoint, '/sync', { cwd: '/x/demo' })
    expect(await first.json()).toEqual({ choice: { name: 'mac', token: 't1' } })
    const second = await postJson(endpoint, '/sync', { cwd: '/x/demo', choice: 'remote', token: 't1' })
    expect(await second.json()).toEqual({ notices: [{ code: 'sync_pulled' }] })
    expect(seen).toEqual([{ cwd: '/x/demo' }, { cwd: '/x/demo', choice: 'remote', token: 't1' }])
  })

  test('forwards a cancel alone and answers only after the handler finished', async () => {
    const seen: unknown[] = []
    let finish: () => void = noop
    const { endpoint } = await setupApi({
      onSync: async (req) => {
        seen.push(req)
        await new Promise<void>((r) => {
          finish = r
        })
        return {}
      },
    })
    let answered = false
    const reply = postJson(endpoint, '/sync', { cwd: '/x/demo', cancel: true, choice: 'remote', token: 't' }).then(async (r) => {
      answered = true
      return r.json() as Promise<unknown>
    })
    await waitFor(() => seen.length === 1)
    expect(seen).toEqual([{ cwd: '/x/demo', cancel: true }])
    await Bun.sleep(20)
    expect(answered).toBe(false)
    finish()
    expect(await reply).toEqual({})
  })

  test('answers an empty object for bad bodies and failing handlers without calling the handler for bad bodies', async () => {
    let calls = 0
    const { endpoint } = await setupApi({
      onSync: (req) => {
        calls++
        return req.cwd === '/boom' ? Promise.reject(new Error('x')) : Promise.resolve({})
      },
    })
    for (const body of ['nope', JSON.stringify({}), JSON.stringify({ cwd: 5 }), JSON.stringify({ cwd: '/a', choice: 'x' })]) {
      expect(await (await postJson(endpoint, '/sync', body)).json()).toEqual({})
    }
    expect(calls).toBe(0)
    expect(await (await postJson(endpoint, '/sync', { cwd: '/boom' })).json()).toEqual({})
    expect(calls).toBe(1)
  })
})
