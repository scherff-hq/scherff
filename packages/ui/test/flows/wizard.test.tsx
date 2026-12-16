import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import { controlRig, dashboard, flush, key, machines, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const rows = (rig: ControlRig): (string | null)[] =>
  [...rig.one('flow').querySelectorAll('[data-testid=action]')].map((el) => el.textContent).filter((text) => text !== en['wizard.back'])
const said = (rig: ControlRig): string | null => rig.one('flow-bubble').textContent
const pick = (rig: ControlRig, label: string): void => {
  const found = [...rig.one('flow').querySelectorAll('[data-testid=action]')].find((el) => el.textContent === label)
  if (found === undefined) throw new Error(`Missing button ${label}`)
  rig.press(found as HTMLElement)
}

test('the action row has the repo and machine buttons next to new session and resume', async () => {
  const rig = await controlRig()
  expect([...rig.one('actions').querySelectorAll('[role=button]')].map((el) => el.textContent)).toEqual([
    en['control.new_session'],
    en['control.resume'],
    en['control.repo_add'],
    en['machine.add'],
  ])
})

test('adding a repo walks machine, repo list and sends repo.add for a listed repo', async () => {
  const rig = await controlRig()
  rig.press('ctl-repo')
  await flush()
  expect(said(rig)).toBe(en['wizard.pick_machine'])
  expect(rows(rig)).toEqual(['🖥 mac', '🖥 pi'])
  pick(rig, '🖥 mac')
  expect(said(rig)).toBe(en['wizard.pick_repo'])
  expect(rows(rig)).toEqual(['lab', en['wizard.type_address']])
  pick(rig, 'lab')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'repo.add', machineId: 'm1', label: 'lab', repo: 'https://github.com/o/lab' }])
  expect(rig.all('flow-bubble').length).toBe(0)
})

test('with one online machine the machine step is skipped', async () => {
  const only = machines().filter((machine) => machine.id === 'm1')
  const rig = await controlRig({ dashboard: dashboard({ machines: only }) })
  rig.press('ctl-repo')
  await flush()
  expect(said(rig)).toBe(en['wizard.pick_repo'])
})

test('a typed address is sent from the flow input and a bad one is refused without losing the input', async () => {
  const rig = await controlRig()
  rig.press('ctl-repo')
  await flush()
  pick(rig, '🖥 mac')
  pick(rig, en['wizard.type_address'])
  expect(said(rig)).toBe(en['wizard.address_prompt'])
  const input = rig.one('flow-address')
  type(rig, 'flow-address', 'nonsense')
  key(rig, 'flow-address', 'Enter')
  expect(said(rig)).toBe(en['wizard.invalid_address'])
  expect(rig.one('flow-address')).toBe(input)
  expect((rig.one('flow-address') as HTMLInputElement).value).toBe('nonsense')
  expect(rig.intents()).toEqual([])
  type(rig, 'flow-address', ' https://github.com/o/new ')
  key(rig, 'flow-address', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'repo.add', machineId: 'm1', label: 'new', repo: 'https://github.com/o/new' }])
})

test('back leaves the flow', async () => {
  const rig = await controlRig()
  rig.press('ctl-repo')
  await flush()
  pick(rig, en['wizard.back'])
  expect(rig.all('flow-bubble').length).toBe(0)
})
