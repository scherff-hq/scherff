import { expect } from 'bun:test'
import { REOPEN_DELAY_MS } from '../../src/control/reopen'
import { manualClock } from '../input/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { ACCOUNTS, controlRig, live } from './support'
import type { ControlRig } from './support'

async function back(r: ControlRig, over: NonNullable<Parameters<ControlRig['up']>[1]>): Promise<void> {
  let seen = false
  const off = r.links.onMessage('hello', () => {
    seen = true
  })
  await r.up('mac', over)
  const open = new Set(over.sessions?.map((s) => s.sessionId))
  const closed = (over.interrupted ?? []).filter((s) => !open.has(s.sessionId))
  await until(() => seen && closed.every((s) => r.directory.bySessionId(s.sessionId)?.connected !== true))
  off()
}

const cut = (...tags: string[]) => tags.map((tag) => ({ sessionId: `sid-${tag}`, cwd: '/w/demo' }))

eachStore('sessions cut off by a restart are opened again one by one with their account', async (env) => {
  const clock = manualClock()
  const r = await controlRig(env, { clock })
  let release: (value: undefined) => void = () => undefined
  const held = new Promise<undefined>((resolve) => {
    release = resolve
  })
  await r.up('mac', { sessions: [live('t1', { cwd: '/w/demo', account: 'ab12cd34' }), live('t2', { cwd: '/w/demo', account: 'default' })] })
  await r.down('mac')
  await back(r, { interrupted: cut('t1', 't2'), handlers: { resume: () => held } })
  clock.advance(REOPEN_DELAY_MS - 1)
  expect(r.commands('mac', 'resume')).toEqual([])
  clock.advance(1)
  await until(() => r.commands('mac', 'resume').length === 1)
  release(undefined)
  await r.control.settled()
  expect(r.commands('mac', 'resume').map((c) => c.args)).toMatchObject([
    { sessionId: 'sid-t1', cwd: '/w/demo', provider: 'claude', accountId: 'ab12cd34' },
    { sessionId: 'sid-t2', cwd: '/w/demo', provider: 'claude', accountId: 'default' },
  ])
})

eachStore('one that fails is reported and does not stop the next one', async (env) => {
  const clock = manualClock()
  const r = await controlRig(env, { clock })
  await r.up('mac', { sessions: [live('t1', { cwd: '/w/demo' }), live('t2', { cwd: '/w/demo' })] })
  await r.down('mac')
  await back(r, { interrupted: cut('t1', 't2'), handlers: { resume: (a) => (a.sessionId === 'sid-t1' ? Promise.reject(new Error('no')) : undefined) } })
  clock.advance(REOPEN_DELAY_MS)
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toHaveLength(2)
  expect((await r.notices()).map((n) => n.code)).toEqual(['launch_failed_on'])
})

eachStore('a session that is live, moved to another machine, unknown or whose account is gone stays as it is', async (env) => {
  const clock = manualClock()
  const r = await controlRig(env, { clock })
  await r.up('mac', { sessions: ['live', 'moved', 'orphan'].map((t) => live(t, { cwd: '/w/demo', account: t === 'orphan' ? 'ab12cd34' : 'default' })) })
  await r.down('mac')
  await r.directory.markHandedOff('sid-moved', 'srv', '/w/demo')
  await back(r, {
    accounts: ACCOUNTS.slice(0, 1),
    sessions: [live('live', { cwd: '/w/demo' })],
    interrupted: cut('live', 'moved', 'orphan', 'unknown'),
  })
  clock.advance(REOPEN_DELAY_MS)
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toEqual([])
})

eachStore('nothing is opened when the machine leaves again before the wait is over', async (env) => {
  const clock = manualClock()
  const r = await controlRig(env, { clock })
  await r.up('mac', { sessions: [live('t1', { cwd: '/w/demo' })] })
  await r.down('mac')
  await back(r, { interrupted: cut('t1') })
  await r.down('mac')
  clock.advance(REOPEN_DELAY_MS)
  await r.control.settled()
  expect(r.commands('mac', 'resume')).toEqual([])
})
