import { expect, test } from 'bun:test'
import { createState, headInfo } from '../../src/index'
import { conversation } from '../support'

test('the sub line joins status, machine, account and folder and marks a live session', () => {
  const state = createState()
  const open = conversation(1, { machineId: 'm1', cwd: '/home/x/project' })
  state.dashboard = {
    machines: [{ id: 'm1', name: 'Box' }],
    sessions: [{ conversationId: open.id, machineName: 'Box', account: 'main' }],
    accounts: [],
  } as never
  expect(headInfo(state, open)).toEqual({ sub: 'Live · Box · main · project', live: true })
  const closed = conversation(2, { machineId: 'm1', status: 'closed' })
  expect(headInfo(state, closed)).toEqual({ sub: 'Closed · Box', live: false })
  expect(headInfo(createState(), conversation(3))).toEqual({ sub: '', live: false })
})

test('a session whose machine is off says so in place of live and is not marked live', () => {
  const state = createState()
  const away = conversation(1, { machineId: 'm1', cwd: '/home/x/project' })
  state.dashboard = {
    machines: [{ id: 'm1', name: 'MacBook' }],
    sessions: [{ conversationId: away.id, machineName: 'MacBook', offline: true }],
    accounts: [],
  } as never
  expect(headInfo(state, away)).toEqual({ sub: 'MacBook is off · project', live: false })
})
