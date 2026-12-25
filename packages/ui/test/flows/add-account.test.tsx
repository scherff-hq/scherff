import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { applyEvent, en, setUiLocale } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { must } from '../list/support'
import { CAPS, CLAUDE, chip, chipOn, chipTexts, controlRig, dashboard, flush, machines } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const GEMINI = { id: 'gemini', label: 'Gemini', capabilities: { ...CAPS, accounts: true, login: true } }

async function opened(data: DashboardState = dashboard({ connections: [] })): Promise<ControlRig> {
  const rig = await controlRig({ dashboard: data, section: 'quota' })
  rig.press('accounts-add')
  await flush()
  return rig
}

function withGemini(): DashboardState {
  const [first, ...rest] = machines()
  const gemini = [
    { id: 'default', label: 'a@example.com', isDefault: true, removable: false, loggedIn: true },
    { id: 'e5f6a7b8', label: 'b@example.com', isDefault: false, removable: true, loggedIn: true },
  ]
  return dashboard({
    machines: [{ ...first, accounts: { claude: first?.accounts.claude ?? [], gemini }, providers: [CLAUDE, GEMINI] }, ...rest] as never,
    connections: [],
  })
}

test('the dialog first asks for the type: subscription or API key', async () => {
  const rig = await opened()
  expect(rig.all('addaccount').length).toBe(1)
  expect(chipTexts(rig, 'aa-type')).toEqual([en['models.type_subscription'], en['models.type_api']])
  expect(chipOn(rig, 'aa-type')).toBe('subscription')
})

test('without a connections panel the API key option is not offered', async () => {
  const rig = await opened(dashboard())
  expect(chipTexts(rig, 'aa-type')).toEqual([en['models.type_subscription']])
  expect(rig.all('ac-key').length).toBe(0)
})

test('the subscription path lists online machines that can add an account, and a single provider is preselected', async () => {
  const rig = await opened()
  expect(chipTexts(rig, 'aa-machine')).toEqual(['mac', 'pi'])
  chip(rig, 'aa-machine', 'm1')
  expect(chipOn(rig, 'aa-machine')).toBe('m1')
  expect(rig.one('aa-provider-group').getAttribute('aria-hidden')).toBe('true')
})

test('with one machine able to add it is preselected', async () => {
  const [first, second, third] = machines()
  const rig = await opened(dashboard({ machines: [first, { ...second, accounts: {} }, third] as never, connections: [] }))
  expect(chipOn(rig, 'aa-machine')).toBe('m1')
})

test('continue is off until a machine is chosen, then claude starts the account login and closes the dialog', async () => {
  const rig = await opened()
  expect(rig.one('aa-continue').getAttribute('aria-disabled')).toBe('true')
  chip(rig, 'aa-machine', 'm1')
  rig.press('aa-continue')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'account.loginStart', machineId: 'm1', provider: 'claude' }])
  expect(rig.state.login).toMatchObject({ machineId: 'm1', provider: 'claude', kind: 'account' })
  expect(rig.all('addaccount').length).toBe(0)
})

test('a provider with its own login starts an add login', async () => {
  const rig = await opened(withGemini())
  chip(rig, 'aa-machine', 'm1')
  expect(chipTexts(rig, 'aa-provider')).toEqual(['Claude', 'Gemini'])
  chip(rig, 'aa-provider', 'gemini')
  rig.press('aa-continue')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'provider.login', machineId: 'm1', provider: 'gemini', add: true }])
  expect(rig.state.login).toMatchObject({ machineId: 'm1', provider: 'gemini', kind: 'provider', add: true })
})

const CODEX = { id: 'codex', label: 'Codex' }

function board(over: object): DashboardState {
  const [first, ...rest] = machines()
  return dashboard({ machines: [{ ...first, ...over }, ...rest] as never, connections: [] })
}

function update(rig: ControlRig, state: DashboardState): void {
  act(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: rig.state.seq + 1, state } as never)
  })
}

async function installing(): Promise<ControlRig> {
  const rig = await opened(board({ installable: [CODEX] }))
  chip(rig, 'aa-machine', 'm1')
  chip(rig, 'aa-provider', 'codex')
  rig.press('aa-continue')
  await flush()
  update(rig, board({ installable: [CODEX], installing: ['codex'] }))
  await flush()
  return rig
}

test('an offline machine is not offered', async () => {
  const rig = await opened()
  expect(chipTexts(rig, 'aa-machine')).not.toContain('old')
})

test('an agent that is not on the machine yet is offered and says it will be installed first', async () => {
  const rig = await opened(board({ installable: [CODEX] }))
  chip(rig, 'aa-machine', 'm1')
  expect(chipTexts(rig, 'aa-provider')).toEqual(['Claude', 'Codex'])
  expect(rig.all('aa-install').length).toBe(0)
  chip(rig, 'aa-provider', 'codex')
  expect(rig.text('aa-install')).toBe(en['models.install_first'].replace('{provider}', 'Codex').replace('{machine}', 'mac'))
})

test('continue installs it, waits, and then starts the login by itself', async () => {
  const rig = await installing()
  expect(rig.intents()).toEqual([{ type: 'provider.install', machineId: 'm1', provider: 'codex' }])
  expect(rig.text('aa-install')).toBe(en['models.installing'].replace('{provider}', 'Codex').replace('{machine}', 'mac'))
  expect(rig.one('aa-continue').getAttribute('aria-disabled')).toBe('true')
  const codex = [{ id: 'default', label: 'default', isDefault: true, removable: false }]
  const claude = machines()[0]?.accounts.claude
  update(rig, board({ installable: [], installing: [], accounts: { claude, codex }, providers: [CLAUDE, { ...GEMINI, ...CODEX }] }))
  await flush()
  expect(rig.intents().slice(1)).toEqual([{ type: 'provider.login', machineId: 'm1', provider: 'codex', add: true }])
  expect(rig.all('addaccount').length).toBe(0)
})

test('a failed installation says so and can be tried again', async () => {
  const rig = await installing()
  update(rig, board({ installable: [CODEX], installing: [] }))
  await flush()
  expect(rig.text('aa-install')).toBe(en['models.install_failed'].replace('{provider}', 'Codex'))
  rig.press('aa-continue')
  await flush()
  expect(rig.intents()).toHaveLength(2)
})

test('with no machine able to add, the subscription path says why', async () => {
  const rig = await opened(dashboard({ machines: [], connections: [] }))
  expect(rig.text('aa-none')).toBe(en['models.no_login_machine'])
  expect(rig.all('aa-continue').length).toBe(0)
})

test('cancel closes the dialog without an action', async () => {
  const rig = await opened()
  rig.press('aa-cancel')
  expect(rig.all('addaccount').length).toBe(0)
  expect(rig.intents()).toEqual([])
  expect(must(rig.all('accounts-add')[0])).toBeTruthy()
})
