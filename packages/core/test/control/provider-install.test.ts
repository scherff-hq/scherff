import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { controlRig } from './support'
import type { ControlRig } from './support'

const GEMINI = { id: 'gemini', label: 'Gemini' }

const install = (over: Record<string, unknown> = {}) => ({ type: 'provider.install' as const, machineId: 'mac', provider: 'gemini', ...over })

const posted = async (r: ControlRig) => (await r.notices()).map((n) => n.code)

eachStore('installing says it started and then that it is done, loudly', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { installable: [GEMINI] })
  expect(await r.act(install())).toEqual({ ok: true })
  await until(async () => (await posted(r)).includes('provider_installed'))
  expect(r.commands('mac', 'providerInstall')).toEqual([{ name: 'providerInstall', args: { provider: 'gemini' } }])
  expect(await r.notices()).toEqual([
    { code: 'installing', params: { provider: 'Gemini', name: 'MacBook' } },
    { code: 'provider_installed', params: { provider: 'Gemini', name: 'MacBook' } },
  ])
  expect((await r.control_()).map((m) => m.notify)).toEqual([false, true])
})

eachStore('a failed install says why and keeps secrets out', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    installable: [GEMINI],
    handlers: {
      providerInstall: () => {
        throw new AgentCommandError({ code: 'provider_install_failed', detail: 'fetch https://me:ghp_secret@host.example/x failed' })
      },
    },
  })
  await r.act(install())
  await until(async () => (await posted(r)).includes('provider_install_error'))
  expect((await r.notices()).at(-1)).toEqual({
    code: 'provider_install_error',
    params: { provider: 'Gemini', error: 'fetch https://me:***@host.example/x failed' },
  })
})

eachStore('a provider the machine did not offer, an unknown machine and an offline machine are refused without a word', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { installable: [GEMINI] })
  expect(await r.act(install({ provider: 'codex' }))).toEqual({
    ok: false,
    code: 'provider_not_installable',
    params: { provider: 'codex', machine: 'MacBook' },
  })
  expect(await r.act(install({ machineId: 'srv' }))).toEqual({ ok: false, code: 'offline' })
  expect(await r.act(install({ machineId: 'nowhere' }))).toEqual({ ok: false, code: 'no_machine' })
  expect(await r.control_()).toEqual([])
  expect(r.commands('mac', 'providerInstall')).toEqual([])
})

eachStore('an old agent that never sends the list cannot be asked to install anything', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(install())).toEqual({ ok: false, code: 'provider_not_installable', params: { provider: 'gemini', machine: 'MacBook' } })
  expect((await r.control.dashboard.state()).machines[0]?.installable).toEqual([])
})

eachStore('a second request while one runs posts nothing new', async (env) => {
  const r = await controlRig(env)
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await r.up('mac', { installable: [GEMINI], handlers: { providerInstall: () => gate.then(() => undefined) } })
  await r.act(install())
  expect(await r.act(install())).toEqual({ ok: true })
  await until(async () => (await r.control.dashboard.state()).machines[0]?.installing?.[0] === 'gemini')
  release()
  await until(async () => (await posted(r)).includes('provider_installed'))
  expect(await posted(r)).toEqual(['installing', 'provider_installed'])
  expect((await r.control.dashboard.state()).machines[0]?.installing).toEqual([])
})

eachStore('the dashboard lists what a machine can install and the list follows the agent after an install', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { installable: [GEMINI] })
  expect((await r.control.dashboard.state()).machines.map((m) => [m.id, m.installable])).toEqual([
    ['mac', [GEMINI]],
    ['srv', []],
  ])
  r.agents.mac?.send({ type: 'accounts', accounts: [], providers: [CLAUDE_PROVIDER, { ...CLAUDE_PROVIDER, id: 'gemini', label: 'Gemini' }], installable: [] })
  await until(async () => (await r.control.dashboard.state()).machines[0]?.installable?.length === 0)
})

eachStore('an install whose first note cannot be written is not left running', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { installable: [GEMINI] })
  const { conversations } = r.store
  const list = conversations.list.bind(conversations)
  let failed = false
  conversations.list = () => {
    if (failed) return list()
    failed = true
    return Promise.reject(new Error('store is away'))
  }
  expect(await r.act(install())).toEqual({ ok: true })
  await until(async () => (await posted(r)).includes('provider_install_error'))
  await until(async () => (await r.control.dashboard.state()).machines[0]?.installing?.length === 0)
  expect(failed).toBe(true)
  expect(r.commands('mac', 'providerInstall')).toEqual([])
})
