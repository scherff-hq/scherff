import { expect } from 'bun:test'
import { limitsOf, newUlid } from '../../src/index'
import { alarmOf, alarmRig, fire } from '../alarms/support'
import { until } from '../support/helpers'
import { manualClock } from '../input/support'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { ACCOUNTS, controlRig, live } from './support'
import type { ControlRig } from './support'

const usageOf = (r: ControlRig, machine: string, entries: { accountId: string; usage?: Record<string, unknown> }[]) => {
  r.agents[machine]?.send({ type: 'usage', entries } as never)
}

eachStore('the dashboard lists every machine with its state, favorites, accounts, usage and quota', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 9 } } }, { accountId: 'ab12cd34' }])
  await until(() => r.links.usage('mac', 'claude').size === 2)
  const state = await r.control.dashboard.state()
  expect(state.machines.map((m) => [m.id, m.name, m.online])).toEqual([
    ['mac', 'MacBook', true],
    ['srv', 'Server', false],
  ])
  expect(state.machines[0]?.favorites).toEqual([{ label: 'demo', path: '/w/demo' }])
  expect(state.machines[0]?.accounts.claude).toEqual([
    { id: 'default', label: 'me@x', isDefault: true, usage: { fiveHour: { utilization: 9 } }, removable: false },
    { id: 'ab12cd34', label: 'work@x', isDefault: false, removable: true },
  ])
  expect(state.machines[1]?.accounts).toEqual({})
  expect(state.quota).toEqual({ claude: { level: 'ok', max: 9 } })
  expect(state.mode).toBe('desk')
  expect(state.mirror).toBe('summary')
})

eachStore('an account the agent probed without usage carries the missing flag to the dashboard', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  r.agents.mac?.send({
    type: 'usage',
    entries: [
      { accountId: 'default', usage: { fiveHour: { utilization: 9 } } },
      { accountId: 'ab12cd34', missing: true },
    ],
  } as never)
  await until(() => r.links.usageMissing('mac', 'claude', 'ab12cd34'))
  const accounts = (await r.control.dashboard.state()).machines[0]?.accounts.claude
  expect(accounts?.map((a) => a.usageMissing)).toEqual([undefined, true])
})

eachStore('an offline machine keeps its last known favorites and shows no accounts', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.down('mac')
  const mac = (await r.control.dashboard.state()).machines.find((m) => m.id === 'mac')
  expect(mac?.online).toBe(false)
  expect(mac?.favorites).toEqual([{ label: 'demo', path: '/w/demo' }])
  expect(mac?.accounts).toEqual({})
})

eachStore('a live session carries provider, capabilities, status, machine, account and context', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { status: 'busy', account: 'ab12cd34', contextUsed: 40_000, contextLimit: 200_000 })] })
  const [entry] = (await r.control.dashboard.state()).sessions
  expect(entry).toMatchObject({
    conversationId: r.conversation('t1@mac'),
    status: 'busy',
    machineId: 'mac',
    machineName: 'MacBook',
    provider: 'claude',
    account: 'work@x',
    context: { used: 40_000, limit: 200_000 },
  })
  expect(entry?.title).toBe(r.directory.lead(r.session('t1@mac')).title)
  expect(entry?.capabilities).toEqual({
    accounts: true,
    usage: true,
    context: true,
    handoff: true,
    rollover: true,
    compact: true,
    terminal: true,
    resume: true,
    pastSessions: true,
    subagents: true,
    login: false,
  })
  expect(entry?.actions.map((b) => b.action.type)).toEqual(['session.close', 'session.switchAccount', 'session.continueWith'])
})

eachStore('dashboard actions carry no button id because they are performed as actions and never invoked by id', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { status: 'idle' })] })
  const [entry] = (await r.control.dashboard.state()).sessions
  expect(entry?.actions.map((a) => Object.keys(a).sort())).toEqual([
    ['action', 'label'],
    ['action', 'label'],
    ['action', 'label'],
  ])
  const close = entry?.actions.find((a) => a.action.type === 'session.close')
  if (close === undefined) throw new Error('no close action')
  expect(await r.act(close.action)).toEqual({ ok: true })
})

eachStore('the account of a session shows only when there is more than one account', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { account: 'default' })], accounts: [ACCOUNTS[0] ?? { id: 'default', isDefault: true }] })
  const [entry] = (await r.control.dashboard.state()).sessions
  expect(entry?.account).toBeUndefined()
  expect(entry?.actions.map((b) => b.action.type)).toEqual(['session.close'])
})

eachStore('ended sessions are not listed', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1'), live('t2', { status: 'ended', connected: false })] })
  expect((await r.control.dashboard.state()).sessions.map((s) => s.conversationId)).toEqual([r.conversation('t1@mac')])
})

eachStore('a provider without accounts, usage and context shows none of them', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('g1', { provider: 'unknown-provider', account: 'ab12cd34', contextUsed: 1, contextLimit: 2 })] })
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 97 } } }])
  await until(() => r.links.usage('mac', 'claude').size === 1)
  const state = await r.control.dashboard.state()
  const [entry] = state.sessions
  expect(entry?.provider).toBe('unknown-provider')
  expect(entry?.capabilities).toEqual({
    accounts: false,
    usage: false,
    context: false,
    handoff: false,
    rollover: false,
    compact: false,
    terminal: false,
    resume: false,
    pastSessions: false,
    subagents: false,
    login: false,
  })
  expect(entry?.account).toBeUndefined()
  expect(entry?.context).toBeUndefined()
  expect(entry?.actions.map((b) => b.action.type)).toEqual(['session.close'])
  expect(Object.keys(state.quota)).toEqual(['claude'])
  expect(Object.keys(state.machines[0]?.accounts ?? {})).toEqual(['claude'])
})

eachStore('the last used account and logged out accounts are flagged', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { accounts: [...ACCOUNTS, { id: 'cd56ef78', isDefault: false, email: 'old@x', loggedIn: false }] })
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  const accounts = (await r.control.dashboard.state()).machines[0]?.accounts.claude
  expect(accounts?.find((a) => a.id === 'ab12cd34')?.last).toBe(true)
  expect(accounts?.find((a) => a.id === 'default')?.last).toBeUndefined()
  expect(accounts?.find((a) => a.id === 'cd56ef78')?.loggedOut).toBe(true)
})

eachStore('mode, mirror and sync show in the state and the sync flag needs syncTimeoutSeconds', async (env) => {
  const r = await controlRig(env)
  await r.store.settings.setMode('away')
  await r.store.settings.setMirror('full')
  expect(await r.control.dashboard.state()).toMatchObject({ mode: 'away', mirror: 'full' })
  expect((await r.control.dashboard.state()).sync).toBeUndefined()
  const withSync = await controlRig(env, { config: { syncTimeoutSeconds: 20 } })
  expect((await withSync.control.dashboard.state()).sync).toBe(true)
  await withSync.store.settings.setSyncOn(false)
  expect((await withSync.control.dashboard.state()).sync).toBe(false)
})

eachStore('several changes in one tick publish one dashboard.updated', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  await r.control.settled()
  const before = (await r.dashboards()).length
  await r.store.settings.setMode('away')
  r.control.dashboard.schedule()
  r.control.dashboard.schedule()
  r.control.dashboard.schedule()
  await r.control.settled()
  const after = await r.dashboards()
  expect(after).toHaveLength(before + 1)
  expect(after.at(-1)?.state.mode).toBe('away')
})

eachStore('an unchanged state publishes nothing again', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 9 } } }])
  await until(() => r.links.usage('mac', 'claude').size === 1)
  await r.control.settled()
  const before = (await r.dashboards()).length
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 9 } } }])
  await r.control.settled()
  r.control.dashboard.schedule()
  await r.control.settled()
  expect(await r.dashboards()).toHaveLength(before)
})

eachStore('a usage change publishes the new level', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 9 } } }])
  await until(async () => (await r.dashboards()).at(-1)?.state.quota.claude?.max === 9)
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 97 } } }])
  await until(async () => (await r.dashboards()).at(-1)?.state.quota.claude?.level === 'critical')
})

eachStore('a session status change reaches the dashboard', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { status: 'idle' })] })
  await r.control.settled()
  await r.hook('mac', 't1', 'UserPromptSubmit', { prompt: 'go' }, live('t1', { status: 'busy' }))
  await until(async () => (await r.dashboards()).at(-1)?.state.sessions[0]?.status === 'busy')
})

eachStore('a lower quota level is published once the window reset time passes', async (env) => {
  const clock = manualClock(Date.parse('2026-12-07T10:00:00Z'))
  const r = await controlRig(env, { clock })
  await r.up('mac')
  const resetsAt = new Date(clock.now() + 60_000).toISOString()
  usageOf(r, 'mac', [{ accountId: 'default', usage: { fiveHour: { utilization: 97, resetsAt } } }])
  await until(async () => (await r.dashboards()).at(-1)?.state.quota.claude?.level === 'critical')
  clock.advance(61_001)
  await until(async () => (await r.dashboards()).at(-1)?.state.quota.claude?.level === 'ok')
  expect((await r.dashboards()).at(-1)?.state.quota.claude).toEqual({ level: 'ok', max: 0 })
})

eachStore('a live session shows the conversation title chosen in Scherff instead of the agent name', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { name: 'Branched session (Branch 2) 2' })] })
  const id = r.conversation('t1@mac')
  expect((await r.control.dashboard.state()).sessions[0]?.title).toBe('Branched session (Branch 2) 2')
  await r.store.conversations.update(id, { title: 'demo-core-notes 2', titleSource: 'name' })
  expect((await r.control.dashboard.state()).sessions[0]?.title).toBe('demo-core-notes 2')
})

eachStore('a past session shows the title of the conversation that holds it when that title was chosen in Scherff', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      pastSessions: () => ({
        sessions: [
          { sessionId: 'cafe0001', cwd: '/w/demo', title: 'Branched session (Branch 2)', mtime: 1 },
          { sessionId: 'cafe0002', cwd: '/w/demo', title: 'plain', mtime: 2 },
        ],
      }),
    },
  })
  const now = env.clock.now()
  await r.store.conversations.create({
    id: newUlid(now),
    kind: 'session',
    title: 'demo-core-notes',
    titleSource: 'name',
    status: 'closed',
    machineId: 'mac',
    cwd: '/w/demo',
    sessionId: 'cafe0001',
    createdAt: now,
    updatedAt: now,
  })
  expect((await r.control.pastSessions('mac', '/w/demo')).map((p) => p.title)).toEqual(['demo-core-notes', 'plain'])
})

eachStore('a session that connects without any hook is on the published dashboard right away', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  const create = r.store.conversations.create.bind(r.store.conversations)
  r.store.conversations.create = async (conversation) => {
    await new Promise((done) => setTimeout(done, 40))
    return create(conversation)
  }
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('fresh') } })
  await until(() => r.directory.get('fresh@mac')?.conversationId !== undefined)
  await r.flow.settled()
  await r.control.dashboard.settled()
  expect((await r.dashboards()).at(-1)?.state.sessions.map((entry) => entry.conversationId)).toContain(r.directory.get('fresh@mac')?.conversationId)
})

eachStore('past sessions come from the machine and invalid entries are dropped', async (env) => {
  const r = await controlRig(env)
  const asked: unknown[] = []
  await r.up('mac', {
    handlers: {
      pastSessions: (a) => {
        asked.push(a)
        return {
          sessions: [
            { sessionId: 'cafe0001', cwd: '/w/demo', title: 'old work', mtime: 1 },
            { sessionId: '', cwd: '/w/demo', title: 'bad', mtime: 2 },
            { cwd: '/w/demo' },
          ],
        } as never
      },
    },
  })
  expect(await r.control.pastSessions('mac', '/w/demo', 5)).toEqual([{ sessionId: 'cafe0001', cwd: '/w/demo', title: 'old work', mtime: 1 }])
  expect(asked).toEqual([{ cwd: '/w/demo', limit: 5 }])
  expect(await r.control.pastSessions('srv', '/w/demo')).toEqual([])
})

eachStore('gemini rows appear with limits and login state and cannot be removed without the accounts capability', async (env) => {
  const r = await controlRig(env)
  const geminiUsage = { limits: [{ id: 'gemini-weekly', label: 'Gemini Models', window: 'weekly' as const, utilization: 30 }] }
  await r.up('mac', {
    providerAccounts: [{ provider: 'gemini', id: 'default', isDefault: true, loggedIn: true }],
    providers: [
      CLAUDE_PROVIDER,
      { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false, usage: true, login: true } },
    ],
  })
  r.agents.mac?.send({ type: 'usage', entries: [], providerEntries: [{ provider: 'gemini', accountId: 'default', usage: geminiUsage }] })
  await until(() => r.links.usage('mac', 'gemini').size === 1)
  const state = await r.control.dashboard.state()
  expect(state.machines[0]?.accounts.gemini).toEqual([
    { id: 'default', label: 'default', isDefault: true, usage: geminiUsage, removable: false, loggedIn: true },
  ])
  expect(Object.keys(state.quota)).toEqual(['claude', 'gemini'])
})

eachStore('the last used account is flagged per provider', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    providerAccounts: [
      { provider: 'gemini', id: 'default', isDefault: true, loggedIn: true },
      { provider: 'gemini', id: 'e5f6a7b8', isDefault: false, email: 'b@example.com', loggedIn: true },
    ],
    providers: [CLAUDE_PROVIDER, { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, login: true } }],
  })
  await r.store.settings.set('lastAccount.mac', 'ab12cd34')
  await r.store.settings.set('lastAccount.mac.gemini', 'e5f6a7b8')
  const accounts = (await r.control.dashboard.state()).machines[0]?.accounts
  expect(accounts?.claude?.filter((a) => a.last === true).map((a) => a.id)).toEqual(['ab12cd34'])
  expect(accounts?.gemini?.filter((a) => a.last === true).map((a) => a.id)).toEqual(['e5f6a7b8'])
})

eachStore('continue with is offered when another provider exists', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    providers: [CLAUDE_PROVIDER, { id: 'gemini', label: 'Gemini', capabilities: { ...CLAUDE_PROVIDER.capabilities, accounts: false } }],
    sessions: [live('t1', { status: 'idle' })],
  })
  const [entry] = (await r.control.dashboard.state()).sessions
  const button = entry?.actions.find((b) => b.action.type === 'session.continueWith')
  expect(button?.label).toEqual({ code: 'button_continue_with' })
})

eachStore('continue with is not offered when there is no other target', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { accounts: [{ id: 'default', isDefault: true, email: 'me@x' }], sessions: [live('t1', { status: 'idle' })] })
  const [entry] = (await r.control.dashboard.state()).sessions
  expect(entry?.actions.map((b) => b.action.type)).toEqual(['session.close'])
})

eachStore('only sessions of providers that send permission options carry the auto accept state and it follows the stored flag', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { status: 'idle' }), live('g1', { provider: 'gemini', status: 'idle' })] })
  const find = async (key: string) => (await r.control.dashboard.state()).sessions.find((s) => s.conversationId === r.conversation(key))
  expect((await find('t1@mac'))?.autoAccept).toBeUndefined()
  expect((await find('g1@mac'))?.autoAccept).toBe(false)
  await r.store.settings.setAutoAccept(r.conversation('g1@mac'), true)
  expect((await find('g1@mac'))?.autoAccept).toBe(true)
})

eachStore('dashboard state lists alarms with last run and settings', async (env) => {
  const r = await alarmRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  const conversationId = r.conversation('t1@mac')
  const once = alarmOf(r, { title: 'once', target: { kind: 'conversation', conversationId }, createdVia: 'telegram' })
  const cron = alarmOf(r, {
    title: 'cron',
    target: { kind: 'session', machineId: 'srv', cwd: '/w/x', provider: 'claude' },
    schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' },
    nextRunAt: r.clock.now() + 3_600_000,
    createdBy: { kind: 'session', conversationId },
    notifyOnFire: false,
  })
  await fire(r, once)
  await r.store.alarms.insert(cron)
  const state = await r.control.dashboard.state()
  const byTitle = (title: string) => state.alarms.find((a) => a.title === title)
  expect(byTitle('once')).toMatchObject({
    id: once.id,
    status: 'done',
    target: 'conversation',
    machineId: 'mac',
    machineName: 'MacBook',
    machineOnline: true,
    createdBy: { kind: 'user', via: 'telegram' },
    schedule: { kind: 'once', runAt: once.schedule.kind === 'once' ? once.schedule.runAt : 0 },
    notifyOnFire: true,
    lastRun: { state: 'delivered', late: false, skipped: 0 },
  })
  expect(byTitle('cron')).toMatchObject({
    target: 'session',
    machineId: 'srv',
    machineName: 'Server',
    machineOnline: false,
    createdBy: { kind: 'session', title: (await r.store.conversations.get(conversationId))?.title },
    schedule: { kind: 'cron', cron: '0 * * * *', timezone: 'UTC' },
    nextRunAt: cron.nextRunAt,
    notifyOnFire: false,
  })
  expect(byTitle('cron')?.lastRun).toBeUndefined()
  expect(state.alarmSettings).toEqual({ defaults: limitsOf(r.config), effective: limitsOf(r.config) })
})

eachStore('alarm.settings updates effective limits in the next state', async (env) => {
  const r = await alarmRig(env)
  const handler = r.alarms.actions['alarm.settings']
  expect(await handler?.({ type: 'alarm.settings', patch: { maxActive: 40 } })).toEqual({ ok: true })
  const settings = (await r.control.dashboard.state()).alarmSettings
  expect(settings?.effective.maxActive).toBe(40)
  expect(settings?.defaults.maxActive).toBe(r.config.maxActive)
  expect(await handler?.({ type: 'alarm.settings', patch: { maxActive: 0 } })).toMatchObject({ ok: false, code: 'alarm_bad_limits' })
  expect((await r.control.dashboard.state()).alarmSettings?.effective.maxActive).toBe(40)
})

eachStore('without an alarms source the dashboard has no alarms and no settings', async (env) => {
  const r = await controlRig(env)
  const state = await r.control.dashboard.state()
  expect(state.alarms).toEqual([])
  expect(state.alarmSettings).toBeUndefined()
})
