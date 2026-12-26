import { expect, test } from 'bun:test'
import { chatQuota, createState } from '../../src/index'
import type { State } from '../../src/index'
import { conversation, ulid } from '../support'

const window = (utilization: number, extra: object = {}) => ({ utilization, ...extra })

function stateWith(accounts: object[], session: object = {}): State {
  const state = createState()
  state.conversations.set(ulid(1), conversation(1))
  state.dashboard = {
    machines: [
      { id: 'm1', accounts: { claude: accounts } },
      { id: 'm2', accounts: { claude: [{ id: 'z', label: 'work', usage: { fiveHour: window(99) } }] } },
    ],
    sessions: [{ conversationId: ulid(1), machineId: 'm1', provider: 'claude', ...session }],
  } as never
  return state
}

const main = { id: 'a', label: 'main', usage: { fiveHour: window(42.4), sevenDay: window(7) } }
const work = { id: 'b', label: 'work', usage: { fiveHour: window(3), sevenDay: window(120) } }

test('a chat shows the quota of the account its session runs on, on its own machine', () => {
  expect(chatQuota(stateWith([main, work], { account: 'work' }), ulid(1))).toEqual([
    { kind: 'session', percent: 3 },
    { kind: 'weekly', percent: 100 },
  ])
})

test('the only account of the machine needs no name, several unnamed ones show nothing', () => {
  expect(chatQuota(stateWith([main]), ulid(1))).toEqual([
    { kind: 'session', percent: 42 },
    { kind: 'weekly', percent: 7 },
  ])
  expect(chatQuota(stateWith([main, work]), ulid(1))).toEqual([])
})

test('an account with named limits only shows its two fullest ones', () => {
  const limits = [
    { id: 'x', label: 'Flash', window: 'weekly', ...window(10) },
    { id: 'y', label: 'Pro', window: 'weekly', ...window(80) },
    { id: 'z', label: 'Lite', window: 'weekly', ...window(30) },
  ]
  expect(chatQuota(stateWith([{ id: 'a', label: 'main', usage: { limits } }]), ulid(1))).toEqual([
    { kind: 'weekly', label: 'Pro', percent: 80 },
    { kind: 'weekly', label: 'Lite', percent: 30 },
  ])
})

test('a chat without a session or an account without usage shows nothing', () => {
  expect(chatQuota(stateWith([{ id: 'a', label: 'main' }]), ulid(1))).toEqual([])
  expect(chatQuota(stateWith([main]), ulid(2))).toEqual([])
  expect(chatQuota(createState(), ulid(1))).toEqual([])
})
