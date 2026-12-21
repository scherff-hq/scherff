import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { formatCost } from '@scherff/sdk/browser'
import { controlRig, dashboard, flush, machines, session } from './support'
import { must } from '../list/support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Machine = DashboardState['machines'][number]

const MODELS = [
  { id: 'model-a', label: 'Model A' },
  { id: 'model-b', label: 'Model B' },
]

function withConnections(extra: Record<string, unknown[]> = {}): DashboardState {
  const [first, second, third] = machines() as [Machine, Machine, Machine]
  const api = (id: string, label: string, body: object) => ({ id, label, isDefault: false, removable: true, api: { kind: 'anthropic', ...body } })
  return dashboard({
    machines: [
      {
        ...first,
        connections: true,
        accounts: { claude: [...(first.accounts.claude ?? []), api('c1', 'work-key', { models: MODELS }), ...(extra.m1 ?? [])] as never },
      },
      {
        ...second,
        connections: true,
        accounts: { claude: [...(second.accounts.claude ?? []), api('c2', 'pi-key', { models: [], error: 'connection_key_rejected' })] as never },
      },
      third,
    ],
  })
}

async function opened() {
  return controlRig({ dashboard: withConnections(), section: 'models' })
}

test('the Models card is absent when no machine supports connections and no connection exists', async () => {
  const rig = await controlRig({ open: true })
  expect(rig.all('santral-card').some((card) => card.getAttribute('data-view') === 'models')).toBe(false)
})

test('the Models card opens a list with one row per machine and connection', async () => {
  const rig = await opened()
  const rows = rig.all('connection')
  expect(rows.map((row) => row.getAttribute('data-id'))).toEqual(['c1', 'c2'])
  const first = must(rig.by('connection', 'id', 'c1'))
  expect(first.textContent).toContain('work-key')
  expect(first.textContent).toContain('mac')
  expect(first.textContent).toContain(en['models.kind_anthropic'])
  expect(first.textContent).toContain(en['models.count'].replace('{count}', '2'))
})

test('a connection with an error shows its text instead of the count', async () => {
  const rig = await opened()
  const row = must(rig.by('connection', 'id', 'c2'))
  expect(row.textContent).toContain('provider rejected this key')
  expect(row.textContent).not.toContain(en['models.count'].replace('{count}', '0'))
})

test('an unknown error code shows the general text', async () => {
  const bad = { id: 'c3', label: 'x-key', isDefault: false, removable: true, api: { kind: 'anthropic', models: [], error: 'something_new' } }
  const rig = await controlRig({ dashboard: withConnections({ m1: [bad] }), section: 'models' })
  expect(must(rig.by('connection', 'id', 'c3')).textContent).toContain(en['models.error_unknown'])
})

test('remove asks first, then sends account.remove', async () => {
  const rig = await opened()
  rig.answers.confirm = false
  rig.press(must(must(rig.by('connection', 'id', 'c1')).querySelector<HTMLElement>('[data-testid=connection-remove]')))
  await flush()
  expect(rig.confirms).toEqual([en['models.remove_confirm'].replace('{name}', 'work-key')])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press(must(must(rig.by('connection', 'id', 'c1')).querySelector<HTMLElement>('[data-testid=connection-remove]')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'account.remove', machineId: 'm1', provider: 'claude', accountId: 'c1', confirm: true }])
})

test('an offline machine keeps its connections listed with its state', async () => {
  const base = withConnections()
  const off = { ...base, machines: base.machines.map((m) => (m.id === 'm1' ? { ...m, online: false } : m)) }
  const rig = await controlRig({ dashboard: off, section: 'models' })
  expect(must(rig.by('connection', 'id', 'c1')).textContent).toContain(en['control.offline'])
})

test('API connections are not in the quota list and are not counted on its card', async () => {
  const rig = await controlRig({ dashboard: withConnections(), section: 'quota' })
  expect(rig.all('account').map((row) => row.getAttribute('data-id'))).toEqual(['a1', 'a2', 'a3', 'b1'])
  cleanup()
  const home = await controlRig({ dashboard: withConnections() })
  const quota = home.by('santral-card', 'view', 'quota')?.textContent ?? ''
  expect(quota).toContain(en['control.quota_summary'].replace('{percent}', '91').replace('{accounts}', '4'))
})

test('a session with cost shows it under the context line', async () => {
  const entry = session(1, { context: { used: 1000, limit: 200000 }, cost: { usd: 1.234, tokens: 5000 } })
  const rig = await controlRig({ dashboard: dashboard({ sessions: [entry] }), section: 'sessions' })
  expect(rig.text('session-cost')).toBe(formatCost({ usd: 1.234, tokens: 5000 }, 'en'))
  const order = [...rig.one('session').querySelectorAll('[data-testid]')].map((node) => node.getAttribute('data-testid'))
  expect(order.indexOf('session-cost')).toBe(order.indexOf('session-context') + 1)
})

test('a session without cost shows no cost line', async () => {
  const rig = await controlRig({ section: 'sessions' })
  expect(rig.all('session-cost').length).toBe(0)
})
