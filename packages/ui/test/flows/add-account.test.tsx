import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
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

test('an offline machine and a machine that must install the provider are not offered', async () => {
  const [first, second, third] = machines()
  const rig = await opened(dashboard({ machines: [{ ...first, installable: [{ id: 'claude', label: 'Claude' }] }, second, third] as never, connections: [] }))
  expect(chipTexts(rig, 'aa-machine')).toEqual(['pi'])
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
