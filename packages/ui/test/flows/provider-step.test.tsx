import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { CAPS, CLAUDE, chip, chipTexts, controlRig, dashboard, flush, machines, offered } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const GEMINI = {
  id: 'gemini',
  label: 'Gemini CLI',
  capabilities: { ...CAPS, accounts: false, handoff: false, compact: false, terminal: false, subagents: false },
}

function both() {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  return [{ ...first, providers: [CLAUDE, GEMINI] }, ...rest]
}

async function opened(list = both()) {
  const rig = await controlRig({ dashboard: dashboard({ machines: list }) })
  rig.press('ctl-new')
  await flush()
  return rig
}

test('a machine with two providers shows a provider choice and only the account provider shows accounts', async () => {
  const rig = await opened()
  expect(chipTexts(rig, 'ns-provider')).toEqual(['Claude', 'Gemini CLI'])
  expect(offered(rig, 'ns-acct')).toBe(true)
  chip(rig, 'ns-provider', 'gemini')
  expect(offered(rig, 'ns-acct')).toBe(false)
})

test('starting with the second provider sends it without an account', async () => {
  const rig = await opened()
  chip(rig, 'ns-provider', 'gemini')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'gemini' }])
})

test('a machine with one provider shows no provider choice and still sends the provider', async () => {
  const rig = await opened()
  chip(rig, 'ns-machine', 'm2')
  expect(rig.all('ns-provider').length).toBe(0)
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm2', cwd: '/srv/lab', provider: 'claude', accountId: 'b1' }])
})

test('a machine that declares only Gemini starts Gemini', async () => {
  const only = [{ id: 'm4', name: 'box', online: true, favorites: [{ label: 'api', path: '/work/api' }], accounts: {}, providers: [GEMINI] }]
  const rig = await opened(only)
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm4', cwd: '/work/api', provider: 'gemini' }])
})
