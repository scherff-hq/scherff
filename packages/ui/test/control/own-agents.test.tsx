import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import { chip, chipTexts, dashboard, flush, machines, quotaRig, type } from '../flows/support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const MODES = [
  { id: 'read-only', name: 'Read only', description: 'Asks before changes' },
  { id: 'agent', name: 'Agent' },
]

const rigWith = (ownAgents: object[] | undefined) => {
  const [first, ...rest] = machines()
  return quotaRig({ dashboard: dashboard({ machines: [{ ...first, ...(ownAgents === undefined ? {} : { ownAgents }) }, ...rest] as never }) })
}

test('the form sends the command and secrets to the chosen machine', async () => {
  const rig = await rigWith([])
  rig.press('accounts-add')
  await flush()
  expect(chipTexts(rig, 'aa-type')).toEqual([en['models.type_subscription'], en['own.type']])
  chip(rig, 'aa-type', 'own')
  type(rig, 'oa-name', 'Mine')
  type(rig, 'oa-command', 'mine --acp')
  type(rig, 'oa-secret-name', 'MY_KEY')
  expect(rig.one('oa-secret-value').getAttribute('type')).toBe('password')
  type(rig, 'oa-secret-value', 'hidden')
  rig.press('ac-save')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'ownAgent.add', machineId: 'm1', label: 'Mine', command: 'mine --acp', env: { MY_KEY: 'hidden' } }])
  expect(rig.all('addaccount')).toHaveLength(0)
})

test('a machine with an old agent does not offer it', async () => {
  const rig = await rigWith(undefined)
  rig.press('accounts-add')
  await flush()
  expect(chipTexts(rig, 'aa-type')).toEqual([en['models.type_subscription']])
  expect(rig.all('own-agents')).toHaveLength(0)
})

test('an agent without a mode says so and a press chooses one', async () => {
  const rig = await rigWith([{ id: 'own-1', label: 'Mine', modes: MODES }])
  expect(rig.one('own-agent-mode-missing').textContent).toBe(en['own.mode_missing'])
  const [readOnly] = rig.all('own-agent-mode')
  if (readOnly === undefined) throw new Error('no mode')
  rig.press(readOnly)
  await flush()
  expect(rig.intents()).toEqual([{ type: 'ownAgent.setMode', machineId: 'm1', provider: 'own-1', mode: 'read-only' }])
})

test('a chosen mode shows its description, and removing asks first', async () => {
  const rig = await rigWith([{ id: 'own-1', label: 'Mine', modes: MODES, mode: 'read-only' }])
  expect(rig.one('own-agent-mode-text').textContent).toBe('Asks before changes')
  rig.answers.confirm = false
  rig.press('own-agent-remove')
  await flush()
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press('own-agent-remove')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'ownAgent.remove', machineId: 'm1', provider: 'own-1', confirm: true }])
})
