import { expect } from 'bun:test'
import { emptyDashboard } from '@scherff/sdk/testing'
import { newUlid } from '../../src/index'
import { rig } from '../support/helpers'
import { eachStore } from '../support/stores'

const gone = () => ({ type: 'message.deleted' as const, id: newUlid(1), conversationId: newUlid(1) })
const board = { type: 'dashboard.updated' as const, state: emptyDashboard }

eachStore('only the newest dashboard is kept, every other event stays', async (env) => {
  const r = await rig(env)
  for (const event of [board, gone(), board, gone(), board, gone()]) await r.bus.publish(event)
  const kept = await r.store.events.after(0, 100)
  expect(kept.map((e) => [e.seq, e.type])).toEqual([
    [2, 'message.deleted'],
    [4, 'message.deleted'],
    [5, 'dashboard.updated'],
    [6, 'message.deleted'],
  ])
})

eachStore('the dashboards an earlier run left behind go with the next one', async (env) => {
  const first = await rig(env)
  await first.bus.publish(board)
  await first.store.close()
  const second = await rig(env)
  await second.bus.publish(board)
  expect((await second.store.events.after(0, 100)).map((e) => e.seq)).toEqual([2])
})
