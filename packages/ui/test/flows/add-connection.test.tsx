import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { controlRig, dashboard, flush, machines, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const KEY = 'sk-ant-test-0000000000000000'

function board(): DashboardState {
  const list = machines()
  return dashboard({ machines: list.map((machine) => (machine.id === 'm3' ? machine : { ...machine, connections: true })) })
}

async function opened(data: DashboardState = board()): Promise<ControlRig> {
  const rig = await controlRig({ dashboard: data, section: 'models' })
  rig.press('models-add')
  await flush()
  return rig
}

function toggle(rig: ControlRig, id: string): void {
  const node = [...rig.one('ac-machines').querySelectorAll('[data-testid=choice]')].find((el) => el.getAttribute('data-id') === id)
  if (node === undefined) throw new Error(`no ${id}`)
  rig.press(node as HTMLElement)
}

test('the form lists only online machines that support connections', async () => {
  const rig = await opened()
  const ids = [...rig.one('ac-machines').querySelectorAll('[data-testid=choice]')].map((el) => el.getAttribute('data-id'))
  expect(ids).toEqual(['m1', 'm2'])
  expect(rig.all('ac-save').length).toBe(1)
})

test('with no such machine it shows the reason and no save button', async () => {
  const list = machines()
  const [first, ...rest] = list
  const api = { id: 'c1', label: 'work-key', isDefault: false, removable: true, api: { kind: 'anthropic', models: [] } }
  const rig = await opened(dashboard({ machines: [{ ...first, accounts: { claude: [api] } }, ...rest] as never }))
  expect(rig.text('ac-none')).toBe(en['models.no_machine'])
  expect(rig.all('ac-save').length).toBe(0)
})

test('saving sends one action per chosen machine and a later press sends only the failed one', async () => {
  const rig = await opened()
  toggle(rig, 'm1')
  toggle(rig, 'm2')
  type(rig, 'ac-name', ' work ')
  type(rig, 'ac-key', KEY)
  const replies: object[] = [{ ok: true }, { ok: false, code: 'connection_key_rejected' }, { ok: true }]
  const fake = rig.fake as unknown as { on: (m: string, p: string, h: () => unknown) => void }
  fake.on('POST', 'intent', () => ({ status: 200, body: replies.shift() }))
  rig.press('ac-save')
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'connection.add', machineId: 'm1', kind: 'anthropic', label: 'work', key: KEY },
    { type: 'connection.add', machineId: 'm2', kind: 'anthropic', label: 'work', key: KEY },
  ])
  expect(rig.all('addconnection').length).toBe(1)
  expect(rig.by('ac-machine-state', 'id', 'm1')?.textContent).toBe(en['models.saved'])
  expect(rig.by('ac-machine-state', 'id', 'm2')?.textContent).toContain('provider rejected this key')
  rig.press('ac-save')
  await flush()
  expect(rig.intents().slice(2)).toEqual([{ type: 'connection.add', machineId: 'm2', kind: 'anthropic', label: 'work', key: KEY }])
  expect(rig.all('addconnection').length).toBe(0)
})

test('the key field is masked and emptied after success, and its value is in no other element', async () => {
  const rig = await opened()
  toggle(rig, 'm1')
  type(rig, 'ac-name', 'work')
  type(rig, 'ac-key', KEY)
  const field = rig.one('ac-key') as HTMLInputElement
  expect(field.type).toBe('password')
  expect(field.getAttribute('autocomplete')).toBe('off')
  expect(field.getAttribute('autocorrect')).toBe('off')
  expect(field.getAttribute('spellcheck')).toBe('false')
  const holders = [...document.querySelectorAll('*')].filter((el) => (el as HTMLInputElement).value === KEY || el.textContent.includes(KEY))
  expect(holders.length).toBe(1)
  expect(holders[0]).toBe(field)
  rig.press('ac-save')
  await flush()
  expect(rig.all('addconnection').length).toBe(0)
  expect([...document.querySelectorAll('*')].some((el) => (el as HTMLInputElement).value === KEY || el.textContent.includes(KEY))).toBe(false)
  rig.press('models-add')
  await flush()
  expect((rig.one('ac-key') as HTMLInputElement).value).toBe('')
})

test('save is off until a name, a key and a machine are given', async () => {
  const rig = await opened()
  expect(rig.one('ac-save').getAttribute('aria-disabled')).toBe('true')
  toggle(rig, 'm1')
  type(rig, 'ac-name', 'work')
  type(rig, 'ac-key', KEY)
  expect(rig.one('ac-save').getAttribute('aria-disabled')).not.toBe('true')
})
