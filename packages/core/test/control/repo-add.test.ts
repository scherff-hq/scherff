import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { controlRig } from './support'
import type { ControlRig } from './support'

const add = (over: Record<string, unknown> = {}) => ({ type: 'repo.add' as const, machineId: 'mac', label: 'demo', repo: 'git@github.com:o/demo.git', ...over })

const posted = async (r: ControlRig) => (await r.notices()).map((n) => n.code)

eachStore('adding a repo says it is cloning and then that it was added, loudly', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(add())).toEqual({ ok: true })
  await until(async () => (await posted(r)).includes('repo_added'))
  expect(r.commands('mac', 'repoAdd')).toEqual([{ name: 'repoAdd', args: { label: 'demo', repo: 'git@github.com:o/demo.git' } }])
  expect(await r.notices()).toEqual([
    { code: 'cloning', params: { label: 'demo', name: 'MacBook' } },
    { code: 'repo_added', params: { label: 'demo', name: 'MacBook' } },
  ])
  expect((await r.control_()).map((m) => m.notify)).toEqual([false, true])
})

eachStore('a failed add says why', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      repoAdd: () => {
        throw new AgentCommandError({ code: 'repo_clone_failed', detail: 'fatal: repository not found' })
      },
    },
  })
  await r.act(add())
  await until(async () => (await posted(r)).includes('repo_failed'))
  expect((await r.notices()).at(-1)).toEqual({ code: 'repo_failed', params: { label: 'demo', error: 'fatal: repository not found' } })
  expect(r.logged.some((e) => e instanceof Error)).toBe(true)
})

eachStore('a failed add never stores credentials from the remote url', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      repoAdd: () => {
        throw new AgentCommandError({ code: 'repo_clone_failed', detail: 'fatal: could not read from https://me:ghp_secret@github.com/o/r.git' })
      },
    },
  })
  await r.act(add())
  await until(async () => (await posted(r)).includes('repo_failed'))
  expect((await r.notices()).at(-1)).toEqual({
    code: 'repo_failed',
    params: { label: 'demo', error: 'fatal: could not read from https://me:***@github.com/o/r.git' },
  })
})

eachStore('an invalid address is reported by the machine without a detail', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    handlers: {
      repoAdd: () => {
        throw new AgentCommandError({ code: 'repo_invalid_address' })
      },
    },
  })
  await r.act(add({ repo: 'nonsense' }))
  await until(async () => (await posted(r)).includes('repo_failed'))
  expect((await r.notices()).at(-1)).toEqual({ code: 'repo_failed', params: { label: 'demo', error: 'repo_invalid_address' } })
})

eachStore('an offline or unknown machine is refused without a word', async (env) => {
  const r = await controlRig(env)
  await r.up('mac')
  expect(await r.act(add({ machineId: 'srv' }))).toEqual({ ok: false, code: 'offline' })
  expect(await r.act(add({ machineId: 'nowhere' }))).toEqual({ ok: false, code: 'no_machine' })
  expect(await r.control_()).toEqual([])
})
