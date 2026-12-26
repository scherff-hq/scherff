import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import type { LaunchRequest } from '../../src/index'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { ACCOUNTS, controlRig, live } from './support'

const ONE = [{ id: 'mac', name: 'MacBook' }]

const start = (over: Record<string, unknown> = {}): Action => ({ type: 'session.start', machineId: 'mac', cwd: '/w/demo', ...over })

const defaultAccount = ACCOUNTS[0] ?? { id: 'default', isDefault: true }

eachStore('a new session launches on the chosen machine with the name and account', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.up('srv')
  expect(await r.act(start({ name: 'idea', accountId: 'ab12cd34' }))).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toEqual([{ name: 'launch', args: { cwd: '/w/demo', provider: 'claude', name: 'idea', accountId: 'ab12cd34' } }])
  expect(r.commands('srv', 'launch')).toEqual([])
  expect(await r.store.settings.get('lastAccount.mac')).toBe('ab12cd34')
})

eachStore('session.start with remember false does not change the remembered account', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.store.settings.set('lastAccount.mac', 'default')
  expect(await r.act(start({ accountId: 'ab12cd34', remember: false }))).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'ab12cd34' })
  expect(await r.store.settings.get('lastAccount.mac')).toBe('default')
})

eachStore('the last used account is taken when none is named and a logged out one is ignored', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  await r.act(start())
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'ab12cd34' })
  const out = await controlRig(env)
  await out.up('mac', { accounts: [defaultAccount, { id: 'ab12cd34', isDefault: false, email: 'work@x', loggedIn: false }] })
  await out.store.settings.set('lastAccount.mac', 'ab12cd34')
  await out.act(start())
  await out.control.settled()
  expect(out.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude' })
})

eachStore('a logged out default account gives way to the first logged in account when nothing is remembered', async (env) => {
  const loggedOutDefault = { ...defaultAccount, loggedIn: false as const }
  const other = { id: 'ab12cd34', isDefault: false, email: 'work@x' }
  const r = await controlRig(env)
  await r.up('mac', { accounts: [loggedOutDefault, other] })
  await r.act(start())
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'ab12cd34' })
  const none = await controlRig(env)
  await none.up('mac', { accounts: [loggedOutDefault, { ...other, loggedIn: false as const }] })
  await none.act(start())
  await none.control.settled()
  expect(none.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude' })
})

eachStore('a single account is used without asking', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { accounts: [defaultAccount] })
  await r.act(start())
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toEqual({ cwd: '/w/demo', provider: 'claude', accountId: 'default' })
})

eachStore('an unknown account, an offline machine and an unknown machine are refused without launching', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(start({ accountId: 'zz' }))).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.act(start({ machineId: 'srv' }))).toEqual({ ok: false, code: 'offline' })
  expect(await r.act(start({ machineId: 'nowhere' }))).toEqual({ ok: false, code: 'no_machine' })
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toEqual([])
  expect(await r.control_()).toEqual([])
})

eachStore('a provider the machine does not declare is not launchable', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(start({ provider: 'unknown-provider' }))).toEqual({
    ok: false,
    code: 'provider_unknown',
    params: { provider: 'unknown-provider', machine: 'MacBook' },
  })
  await r.act(start({ provider: 'claude' }))
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toHaveLength(1)
})

eachStore('repeated taps while a launch is in flight launch only once', async (env) => {
  const r = await controlRig(env)
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await r.up('mac', { handlers: { launch: () => held.then(() => ({ tag: 'n1' })) } })
  await r.act(start())
  await r.act(start())
  await until(() => r.commands('mac', 'launch').length === 1)
  release()
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toHaveLength(1)
  await r.act(start())
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toHaveLength(2)
})

eachStore('a failed launch is reported with the favorite label and the machine when there are several', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      launch: () => {
        throw new AgentCommandError({ code: 'internal', detail: 'account is not logged in: scherff-abcd1234' })
      },
    },
  })
  await r.act(start())
  await r.control.settled()
  expect(await r.notices()).toEqual([{ code: 'launch_failed_on', params: { label: 'demo', machine: 'MacBook' } }, { code: 'not_logged_in' }])
  expect((await r.control_())[0]?.notify).toBe(true)
  expect(r.logged.some((e) => e instanceof Error)).toBe(true)
})

eachStore('a failed launch names a folder outside the favorites by its last segment and skips the machine when there is one', async (env) => {
  const r = await controlRig(env, { machines: ONE })
  await r.up('mac', {
    handlers: {
      launch: () => {
        throw new AgentCommandError({ code: 'cwd_refused', params: { cwd: '/x/blog' } })
      },
    },
  })
  await r.act(start({ cwd: '/x/blog' }))
  await r.control.settled()
  expect(await r.notices()).toEqual([
    { code: 'launch_failed', params: { label: 'blog' } },
    { code: 'cwd_refused', params: { cwd: '/x/blog' } },
  ])
})

eachStore('resuming a past session sends sessionId, cwd and the account of that session', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: 'cafe0001', account: 'ab12cd34' })] })
  await r.down('mac')
  await r.up('mac')
  expect(await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0001' })).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toEqual([{ name: 'resume', args: { cwd: '/w/demo', provider: 'claude', sessionId: 'cafe0001', accountId: 'ab12cd34' } }])
})

eachStore('resuming with an explicit account uses it and remembers it', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0002', provider: 'claude', accountId: 'default' })
  await r.control.settled()
  expect(r.commands('mac', 'resume')[0]?.args).toEqual({ cwd: '/w/demo', provider: 'claude', sessionId: 'cafe0002', accountId: 'default' })
  expect(await r.store.settings.get('lastAccount.mac')).toBe('default')
})

eachStore('resuming with an unknown account is refused before the session changes owner', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: 'cafe0001' })] })
  await r.down('mac')
  await r.up('srv')
  await r.directory.markHandedOff('cafe0001', 'srv', '/s/demo')
  await r.up('mac')
  expect(r.directory.ownerOf('cafe0001')).toBe('srv')
  const refused = await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0001', accountId: 'nobody' })
  expect(refused).toEqual({ ok: false, code: 'action_stale' })
  expect(r.directory.ownerOf('cafe0001')).toBe('srv')
})

eachStore('resuming a session that is live launches nothing', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { sessionId: 'cafe0001' })] })
  expect(await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0001' })).toEqual({ ok: true })
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toEqual([])
})

eachStore('resuming on an offline machine is refused and repeated taps resume once', async (env) => {
  const r = await controlRig(env)
  expect(await r.act({ type: 'session.resumePast', machineId: 'srv', cwd: '/w/demo', sessionId: 'cafe0001', provider: 'claude' })).toEqual({
    ok: false,
    code: 'offline',
  })
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await r.up('mac', { handlers: { resume: () => held.then(() => undefined) } })
  const tap: Action = { type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0001', provider: 'claude' }
  await r.act(tap)
  await r.act(tap)
  await until(() => r.commands('mac', 'resume').length === 1)
  release()
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toHaveLength(1)
})

eachStore('a launch gate decides when the launch starts', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const seen: LaunchRequest[] = []
  r.control.launch.gate = (request) => {
    seen.push(request)
    return Promise.resolve()
  }
  await r.act(start())
  await r.control.settled()
  expect(r.commands('mac', 'launch')).toEqual([])
  expect(seen.map((q) => [q.key, q.machineId, q.cwd, q.sessionId])).toEqual([['new:mac:/w/demo', 'mac', '/w/demo', undefined]])
  await seen[0]?.start()
  expect(r.commands('mac', 'launch')).toHaveLength(1)
  r.control.launch.gate = async (request) => {
    await request.start()
  }
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0003', provider: 'claude' })
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toHaveLength(1)
})

const GEMINI_PROVIDER = { id: 'gemini', label: 'Gemini CLI', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false } }

const refusals: [string, Record<string, string>][] = [
  ['provider_auth', { provider: 'Gemini CLI', machine: 'MacBook', command: 'gemini' }],
  ['provider_failed', { provider: 'Gemini CLI', machine: 'MacBook' }],
  ['provider_limit', { provider: 'Gemini CLI', machine: 'MacBook' }],
  ['session_open', { session: 'abc' }],
  ['resume_failed', { provider: 'Gemini CLI', machine: 'MacBook' }],
  ['cwd_refused', { cwd: '/w/demo' }],
  ['cwd_missing', { cwd: '/w/demo' }],
]

for (const [code, params] of refusals) {
  eachStore(`a launch the agent refuses with ${code} posts that catalog notice with the agent params`, async (env) => {
    const r = await controlRig(env)
    await r.up('mac', {
      providers: [CLAUDE_PROVIDER, GEMINI_PROVIDER],
      handlers: {
        launch: () => {
          throw new AgentCommandError({ code: code as 'provider_auth', params })
        },
      },
    })
    await r.act(start({ provider: 'gemini' }))
    await r.control.settled()
    expect(await r.notices()).toEqual([
      { code: 'launch_failed_on', params: { label: 'demo', machine: 'MacBook' } },
      { code, params },
    ])
  })
}

eachStore('a resume the agent refuses with resume_failed posts that notice', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    providers: [CLAUDE_PROVIDER, GEMINI_PROVIDER],
    handlers: {
      resume: () => {
        throw new AgentCommandError({ code: 'resume_failed', params: { provider: 'Gemini CLI', machine: 'MacBook' } })
      },
    },
  })
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0002', provider: 'gemini' })
  await r.control.settled()
  expect((await r.notices()).at(-1)).toEqual({ code: 'resume_failed', params: { provider: 'Gemini CLI', machine: 'MacBook' } })
})

eachStore('past sessions of the chosen provider are asked from the agent with that provider and Claude without one', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_PROVIDER] })
  await r.control.pastSessions('mac', '/w/demo', 5, 'gemini')
  await r.control.pastSessions('mac', '/w/demo')
  expect(r.commands('mac', 'pastSessions').map((c) => c.args)).toEqual([{ cwd: '/w/demo', limit: 5, provider: 'gemini' }, { cwd: '/w/demo' }])
})

const GEMINI_LOGIN = { ...GEMINI_PROVIDER, capabilities: { ...GEMINI_PROVIDER.capabilities, login: true } }

const authRefusal = () => {
  throw new AgentCommandError({ code: 'provider_auth', params: { provider: 'Gemini CLI', machine: 'MacBook', command: 'gemini' } })
}

eachStore('a provider_auth refusal offers the login button when that machine declares login for the provider', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_LOGIN], handlers: { launch: authRefusal } })
  await r.act(start({ provider: 'gemini' }))
  await r.control.settled()
  const failed = (await r.control_()).at(-1)
  expect(failed?.blocks.at(-1)).toMatchObject({ type: 'notice', code: 'provider_auth' })
  expect(failed?.actions).toHaveLength(1)
  expect(failed?.actions[0]).toHaveLength(1)
  expect(failed?.actions[0]?.[0]?.action).toEqual({ type: 'provider.login', machineId: 'mac', provider: 'gemini' })
  expect(failed?.actions[0]?.[0]?.label).toEqual({ code: 'button_provider_login' })
})

eachStore('a provider_auth refusal has no button without a login declaration and other refusals never have one', async (env) => {
  const plain = await controlRig(env)
  await plain.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_PROVIDER], handlers: { launch: authRefusal } })
  await plain.act(start({ provider: 'gemini' }))
  await plain.control.settled()
  expect((await plain.control_()).at(-1)?.actions).toEqual([])
  const other = await controlRig(env)
  await other.up('mac', {
    providers: [CLAUDE_PROVIDER, GEMINI_LOGIN],
    handlers: {
      launch: () => {
        throw new AgentCommandError({ code: 'provider_failed', params: { provider: 'Gemini CLI', machine: 'MacBook' } })
      },
    },
  })
  await other.act(start({ provider: 'gemini' }))
  await other.control.settled()
  expect((await other.control_()).at(-1)?.actions).toEqual([])
})

eachStore('a resume refused with provider_auth offers the login button too', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_LOGIN], handlers: { resume: authRefusal } })
  await r.act({ type: 'session.resumePast', machineId: 'mac', cwd: '/w/demo', sessionId: 'cafe0009', provider: 'gemini' })
  await r.control.settled()
  expect((await r.control_()).at(-1)?.actions[0]?.[0]?.action).toEqual({ type: 'provider.login', machineId: 'mac', provider: 'gemini' })
})

const GEMINI_ACCOUNTS_PROVIDER = { ...GEMINI_LOGIN, capabilities: { ...GEMINI_LOGIN.capabilities, accounts: true } }
const GEMINI_LIST = [
  { provider: 'gemini', id: 'default', isDefault: true, loggedIn: true },
  { provider: 'gemini', id: 'e5f6a7b8', isDefault: false, email: 'b@example.com', loggedIn: true },
]

eachStore('last account is kept per provider', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_ACCOUNTS_PROVIDER], providerAccounts: GEMINI_LIST })
  await r.act(start({ provider: 'gemini', accountId: 'e5f6a7b8' }))
  await r.act(start({ provider: 'claude', accountId: 'ab12cd34' }))
  expect(await r.store.settings.get('lastAccount.mac')).toBe('ab12cd34')
  expect(await r.store.settings.get('lastAccount.mac.gemini')).toBe('e5f6a7b8')
})

eachStore('the remembered gemini account is taken when none is named and the Claude one stays apart', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_ACCOUNTS_PROVIDER], providerAccounts: GEMINI_LIST })
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  await r.store.settings.set('lastAccount.mac.gemini', 'e5f6a7b8')
  await r.act(start({ provider: 'gemini' }))
  await r.act(start({ provider: 'claude' }))
  await r.control.settled()
  expect(r.commands('mac', 'launch').map((c) => c.args)).toEqual([
    { cwd: '/w/demo', provider: 'gemini', accountId: 'e5f6a7b8' },
    { cwd: '/w/demo', provider: 'claude', accountId: 'ab12cd34' },
  ])
})

eachStore('old Claude last-account setting still picks the Claude account', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  await r.act(start({ provider: 'claude' }))
  await r.control.settled()
  expect(r.commands('mac', 'launch').at(-1)?.args).toMatchObject({ accountId: 'ab12cd34' })
})

eachStore('the login offer after a refusal names the account when it is not the default one', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_ACCOUNTS_PROVIDER], providerAccounts: GEMINI_LIST, handlers: { launch: authRefusal } })
  await r.act(start({ provider: 'gemini', accountId: 'e5f6a7b8' }))
  await r.control.settled()
  expect((await r.control_()).at(-1)?.actions[0]?.[0]?.action).toEqual({ type: 'provider.login', machineId: 'mac', provider: 'gemini', accountId: 'e5f6a7b8' })
  const plain = await controlRig(env)
  await plain.up('mac', { providers: [CLAUDE_PROVIDER, GEMINI_ACCOUNTS_PROVIDER], providerAccounts: GEMINI_LIST, handlers: { launch: authRefusal } })
  await plain.act(start({ provider: 'gemini', accountId: 'default' }))
  await plain.control.settled()
  expect((await plain.control_()).at(-1)?.actions[0]?.[0]?.action).toEqual({ type: 'provider.login', machineId: 'mac', provider: 'gemini' })
})
