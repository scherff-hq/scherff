import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { controlRig, live } from './support'

eachStore('a session whose machine dropped stays listed as offline with only the handoff left until the machine returns', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1', { status: 'busy' }), live('t2')] })
  const id = r.conversation('t1@mac')
  await r.store.conversations.update(r.conversation('t2@mac'), { status: 'closed' })
  await r.down('mac')
  const away = (await r.control.dashboard.state()).sessions
  expect(away.map((s) => [s.conversationId, s.offline, s.actions.length])).toEqual([[id, true, 0]])
  const caps = away[0]?.capabilities
  expect([caps?.terminal, caps?.compact, caps?.subagents, caps?.rollover, caps?.accounts]).toEqual([false, false, false, false, false])
  expect(caps?.handoff).toBe(true)
  await r.up('mac', { sessions: [live('t1', { status: 'idle' })] })
  const back = (await r.control.dashboard.state()).sessions
  expect(back.map((s) => [s.conversationId, s.offline, s.status])).toEqual([[id, undefined, 'idle']])
})

eachStore('a session the machine itself reports as ended is not kept as offline', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', { sessions: [live('t1')] })
  await r.up('mac', { sessions: [] })
  await r.down('mac')
  expect((await r.control.dashboard.state()).sessions).toEqual([])
})
