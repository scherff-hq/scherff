import { describe, expect, test } from 'bun:test'
import { command, dataOf, done, errorOf, ofType, session, setup, tick, ticks } from './support/core'
import { tempState } from './support/sessions'

describe('switchAccount', () => {
  test('stops a hosted idle session, waits for it to go and resumes with the new account', async () => {
    const s = setup()
    const r = command(s, 'switchAccount', { sessionId: 'sid-1', accountId: 'h2' })
    for (let i = 0; i < 10 && s.fakes.called('stop').length === 0; i++) await tick()
    expect(s.fakes.called('resume')).toEqual([])
    s.fakes.sessions = [session({ connected: false, status: 'ended' })]
    s.core.onBridgeChange(s.fakes.sessions[0] ?? session())
    expect(dataOf(await r)).toEqual({ outcome: 'switched' })
    expect(s.fakes.calls.filter((c) => c[0] !== 'bridge')).toEqual([
      ['isHosted', 'tag-1', 42],
      ['stop', 'tag-1'],
      ['resume', '/x/demo', 'sid-1', 'h2'],
      ['setAccount', 'sid-1', 'h2'],
    ])
  })

  test('reports a terminal session or a busy one without touching it', async () => {
    const s = setup({}, (f) => (f.hosted = false))
    expect(dataOf(await command(s, 'switchAccount', { sessionId: 'sid-1', accountId: 'h2' }))).toEqual({ outcome: 'not_hosted' })
    s.fakes.hosted = true
    s.fakes.sessions = [session({ status: 'busy' })]
    expect(dataOf(await command(s, 'switchAccount', { sessionId: 'sid-1', accountId: 'h2' }))).toEqual({ outcome: 'busy' })
    expect([...s.fakes.called('stop'), ...s.fakes.called('resume')]).toEqual([])
  })

  test('an ended session resumes from its stored directory and an unknown one is refused', async () => {
    const s = setup()
    expect(dataOf(await command(s, 'switchAccount', { sessionId: 'sid-old', accountId: 'h2' }))).toEqual({ outcome: 'switched' })
    expect(s.fakes.calls).toEqual([
      ['resume', '/x/old', 'sid-old', 'h2'],
      ['setAccount', 'sid-old', 'h2'],
    ])
    expect(errorOf(await command(s, 'switchAccount', { sessionId: 'sid-none', accountId: 'h2' }))).toEqual({
      code: 'unknown_session',
      params: { session: 'sid-none' },
    })
  })

  test('fails when the session does not stop in time and never resumes', async () => {
    const s = setup({ stopTimeoutMs: 100 })
    const r = command(s, 'switchAccount', { sessionId: 'sid-1', accountId: 'h2' })
    for (let i = 0; i < 10 && s.fakes.called('stop').length === 0; i++) await tick()
    s.clock.advance(100)
    expect(errorOf(await r)).toEqual({ code: 'switch_stop_timeout', params: { tag: 'tag-1', ms: 100 } })
    expect(s.fakes.called('resume')).toEqual([])
    expect(s.clock.timers.size).toBe(0)
  })

  test('a stop that throws gives up the wait and reports the failure', async () => {
    const s = setup({}, (f) => (f.failStop = true))
    expect(errorOf(await command(s, 'switchAccount', { sessionId: 'sid-1', accountId: 'h2' })).code).toBe('internal')
    expect(s.clock.timers.size).toBe(0)
    expect(s.fakes.called('resume')).toEqual([])
  })

  test('a failed switch launch keeps the old account', async () => {
    const state = tempState()
    state.setAccountForSession('sid-old', 'default', 1)
    const s = setup(
      {
        setAccountForSession: (sid, acc) => {
          state.setAccountForSession(sid, acc, 1)
        },
      },
      (f) => {
        f.failResume = true
      },
    )
    expect(errorOf(await command(s, 'switchAccount', { sessionId: 'sid-old', accountId: 'h2' })).code).toBe('internal')
    expect(s.fakes.called('resume')).toEqual([['resume', '/x/old', 'sid-old', 'h2']])
    expect(state.accountForSession('sid-old')).toBe('default')
  })

  test('a successful switch launch records the new account', async () => {
    const state = tempState()
    state.setAccountForSession('sid-old', 'default', 1)
    const s = setup({
      setAccountForSession: (sid, acc) => {
        state.setAccountForSession(sid, acc, 1)
      },
    })
    done(await command(s, 'switchAccount', { sessionId: 'sid-old', accountId: 'h2' }))
    expect(state.accountForSession('sid-old')).toBe('h2')
  })
})

describe('login', () => {
  test('streams url and done events, code and cancel delegate', async () => {
    const s = setup()
    expect(dataOf(await command(s, 'loginStart', {}))).toEqual({ started: true, key: 'abcd1234' })
    expect(dataOf(await command(s, 'loginStart', {}))).toEqual({ started: false, key: 'abcd1234' })
    await s.fakes.loginEvents?.onUrl('https://claude.com/cai/oauth/authorize?x=1')
    await command(s, 'loginCode', { code: 'CODE-1' })
    await s.fakes.loginEvents?.onDone({ kind: 'saved', email: 'c@x' })
    await tick()
    expect(ofType(s.received, 'login').map((m) => m.event)).toEqual([
      { kind: 'url', url: 'https://claude.com/cai/oauth/authorize?x=1' },
      { kind: 'done', result: { kind: 'saved', email: 'c@x' } },
    ])
    expect(s.fakes.calls).toContainEqual(['submitCode', 'CODE-1'])
    expect(dataOf(await command(s, 'loginCancel', {}))).toEqual({ cancelled: true })
    expect(s.fakes.calls).toContainEqual(['cancelLogin', 'abcd1234'])
    expect(dataOf(await command(s, 'loginCancel', {}))).toEqual({ cancelled: false })
  })

  test('every login outcome, including cancelled, sends done followed by the account list', async () => {
    const s = setup()
    await command(s, 'loginStart', {})
    await s.fakes.loginEvents?.onDone({ kind: 'cancelled' })
    s.fakes.accounts = [...s.fakes.accounts, { id: 'h3', isDefault: false, email: 'c@x' }]
    await s.fakes.loginEvents?.onDone({ kind: 'saved', email: 'c@x' })
    await tick()
    const tail = s.received.filter((m) => m.type === 'login' || m.type === 'accounts')
    expect(tail.map((m) => m.type)).toEqual(['login', 'accounts', 'login', 'accounts'])
    expect(tail[0]).toMatchObject({ event: { kind: 'done', result: { kind: 'cancelled' } } })
    expect(tail[3]).toMatchObject({ accounts: [{ id: 'default' }, { id: 'h2' }, { id: 'h3' }] })
  })

  test('loginCancel with a key cancels only the matching flow', async () => {
    const s = setup()
    await command(s, 'loginStart', {})
    expect(dataOf(await command(s, 'loginCancel', { key: 'stale999' }))).toEqual({ cancelled: false })
    expect(s.fakes.flowId).toBe('abcd1234')
    expect(dataOf(await command(s, 'loginCancel', { key: 'abcd1234' }))).toEqual({ cancelled: true })
    expect(s.fakes.called('cancelLogin')).toEqual([
      ['cancelLogin', 'stale999'],
      ['cancelLogin', 'abcd1234'],
    ])
  })
})

describe('accountRemove', () => {
  test('reports the remove result and announces the account list once it is removed', async () => {
    const s = setup({}, (f) => (f.accounts = f.accounts.slice(0, 1)))
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'h2' }))).toEqual({ result: 'removed' })
    expect(ofType(s.received, 'accounts')).toEqual([{ type: 'accounts', accounts: [{ id: 'default', isDefault: true, email: 'a@x' }] }])
    s.fakes.removeResult = 'logout_failed'
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'h2' }))).toEqual({ result: 'logout_failed' })
    expect(ofType(s.received, 'accounts')).toHaveLength(1)
  })

  test('a live session without a known session id still blocks removing its account', async () => {
    const s = setup({}, (f) => (f.sessions = [session({ tag: 'tag-b', sessionId: undefined, account: 'h2' })]))
    expect(s.fakes.sessions[0]?.sessionId).toBeUndefined()
    expect(errorOf(await command(s, 'accountRemove', { accountId: 'h2' }))).toEqual({ code: 'account_in_use', params: { account: 'h2' } })
    expect(s.fakes.called('remove')).toEqual([])
    s.fakes.sessions = [session({ tag: 'tag-b', sessionId: undefined, account: 'h2', connected: false, status: 'ended' })]
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'h2' }))).toEqual({ result: 'removed' })
    expect(s.fakes.called('remove')).toEqual([['remove', 'h2']])
    await ticks(1)
  })

  test('removing a provider account goes to the provider registry and refuses while in use', async () => {
    const removed: string[] = []
    const owned = new Set(['a1b2c3d4'])
    const deps = {
      ownsAccount: (id: string) => owned.has(id),
      removeProviderAccount: (id: string) => {
        removed.push(id)
        return Promise.resolve('removed' as const)
      },
    }
    const s = setup(deps, (f) => (f.sessions = [session({ account: 'default' })]))
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'a1b2c3d4' }))).toEqual({ result: 'removed' })
    expect(removed).toEqual(['a1b2c3d4'])
    expect(s.fakes.called('remove')).toEqual([])
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'h2' }))).toEqual({ result: 'removed' })
    expect(s.fakes.called('remove')).toEqual([['remove', 'h2']])
    const busy = setup(deps, (f) => (f.sessions = [session({ provider: 'gemini', account: 'a1b2c3d4' })]))
    expect(errorOf(await command(busy, 'accountRemove', { accountId: 'a1b2c3d4' }))).toEqual({ code: 'account_in_use', params: { account: 'a1b2c3d4' } })
    expect(removed).toEqual(['a1b2c3d4'])
  })

  test('a running provider login blocks removing its account', async () => {
    const removed: string[] = []
    const logins = { start: () => Promise.resolve(), submitCode: () => undefined, uses: (id: string) => id === 'a1b2c3d4', resendAll: () => undefined }
    const s = setup({
      providerLogins: logins,
      ownsAccount: () => true,
      removeProviderAccount: (id: string) => {
        removed.push(id)
        return Promise.resolve('removed' as const)
      },
    })
    expect(errorOf(await command(s, 'accountRemove', { accountId: 'a1b2c3d4' }))).toEqual({ code: 'account_in_use', params: { account: 'a1b2c3d4' } })
    expect(removed).toEqual([])
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'b2c3d4e5' }))).toEqual({ result: 'removed' })
    expect(removed).toEqual(['b2c3d4e5'])
  })

  test('a live session of another account does not block it', async () => {
    const s = setup({}, (f) => (f.sessions = [session({ account: 'default' })]))
    expect(dataOf(await command(s, 'accountRemove', { accountId: 'h2' }))).toEqual({ result: 'removed' })
  })
})

describe('accounts message', () => {
  test('carries provider accounts', async () => {
    const entry = { provider: 'gemini', id: 'default', isDefault: true }
    const s = setup({ providerAccounts: () => [entry] })
    s.core.onAccountsChanged()
    await tick()
    expect(ofType(s.received, 'accounts').at(-1)).toMatchObject({ type: 'accounts', providerAccounts: [entry] })
    const bare = setup()
    bare.core.onAccountsChanged()
    await tick()
    expect(ofType(bare.received, 'accounts').at(-1)?.providerAccounts).toBeUndefined()
  })
})

describe('connections', () => {
  const api = { kind: 'anthropic', models: [{ id: 'm1', label: 'Model One' }] }

  test('a connection account carries its label and models', () => {
    const connections = { add: () => Promise.resolve({ accountId: 'c1' }), apiOf: (id: string) => (id === 'c1' ? api : undefined) }
    const s = setup({ connections }, (f) => {
      f.accounts = [
        { id: 'default', isDefault: true },
        { id: 'c1', isDefault: false, dir: '/acc/c1', label: 'Work API', api: { kind: 'anthropic' } },
        { id: 'c2', isDefault: false, dir: '/acc/c2', label: 'Gone', api: { kind: 'anthropic' }, loggedIn: false },
      ]
    })
    expect(s.core.hello().accounts).toEqual([
      { id: 'default', isDefault: true },
      { id: 'c1', isDefault: false, dir: '/acc/c1', label: 'Work API', api },
      { id: 'c2', isDefault: false, dir: '/acc/c2', label: 'Gone', loggedIn: false },
    ])
  })

  test('connectionAdd adds through the service and announces the accounts', async () => {
    const added: unknown[] = []
    const connections = {
      add: (args: unknown) => {
        added.push(args)
        return Promise.resolve({ accountId: 'c1' })
      },
      apiOf: () => undefined,
    }
    const s = setup({ connections })
    const args = { kind: 'anthropic' as const, label: 'Work API', key: 'sk-ant-test-0000000000000000' }
    expect(dataOf(await command(s, 'connectionAdd', args))).toEqual({ accountId: 'c1' })
    expect(added).toEqual([args])
    expect(ofType(s.received, 'accounts')).toHaveLength(1)
  })

  test('connectionAdd without a service is not implemented', async () => {
    expect(errorOf(await command(setup(), 'connectionAdd', { kind: 'anthropic', label: 'Work API', key: 'sk-ant-test-0000000000000000' })).code).toBe(
      'not_implemented',
    )
  })
})
