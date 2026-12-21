import { expect } from 'bun:test'
import { eachStore } from '../support/stores'
import { controlRig, live } from './support'

eachStore('a session reports its cost only when the agent sent one', async (env) => {
  const r = await controlRig(env)
  await r.up('mac', {
    sessions: [live('t1', { account: 'ab12cd34', cost: { usd: 0.12, tokens: 48_200 } }), live('t2', { account: 'default' })],
  })
  const sessions = (await r.control.dashboard.state()).sessions
  expect(sessions.find((s) => s.conversationId === r.conversation('t1@mac'))?.cost).toEqual({ usd: 0.12, tokens: 48_200 })
  expect(sessions.find((s) => s.conversationId === r.conversation('t2@mac'))?.cost).toBeUndefined()
})
