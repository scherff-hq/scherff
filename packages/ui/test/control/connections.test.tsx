import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale, tr } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { must } from '../list/support'
import { controlRig, dashboard, flush, machines, openMore } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Machine = DashboardState['machines'][number]

const ID = '0a1b2c3d'
const MODELS = [
  { id: 'model-a', label: 'Model A' },
  { id: 'model-b', label: 'Model B' },
]

const hubAccount = (body: object) => ({ id: ID, label: 'Personal API', isDefault: false, removable: false, api: { kind: 'anthropic', hub: true, ...body } })

function hubBoard(options: { off?: string[]; panel?: boolean } = {}): DashboardState {
  const [first, second, third] = machines() as [Machine, Machine, Machine]
  const legacy: Machine = { id: 'm4', name: 'legacy', online: true, favorites: [], accounts: {}, providers: [] }
  return dashboard({
    ...(options.panel === false ? {} : { connections: [{ id: ID, kind: 'anthropic', label: 'Personal API', off: options.off ?? ['m2'] }] }),
    machines: [
      { ...first, hubConnections: true, accounts: { claude: [...(first.accounts.claude ?? []), hubAccount({ models: MODELS })] as never } },
      {
        ...second,
        hubConnections: true,
        accounts: { claude: [...(second.accounts.claude ?? []), hubAccount({ models: [], error: 'connection_key_rejected' })] as never },
      },
      { ...third, hubConnections: true },
      legacy,
    ],
  })
}

const chipOf = (rig: Awaited<ReturnType<typeof controlRig>>, machine: string) => must(rig.by('connection-machine', 'id', machine))

test('the quota card and screen are called Accounts', () => {
  expect(en['control.quota_heading']).toBe('Accounts')
  expect(tr['control.quota_heading']).toBe('Hesaplar')
})

test('hub accounts stay out of the subscriptions list and are not counted as accounts', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  expect(rig.all('account').map((row) => row.getAttribute('data-id'))).toEqual(['a1', 'a2', 'a3', 'b1'])
  expect(rig.all('connection-only').length).toBe(0)
})

test('each connection shows its label, kind, the largest model count and one chip per machine', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  const rows = rig.all('connection')
  expect(rows.map((row) => row.getAttribute('data-id'))).toEqual([ID])
  const row = must(rows[0])
  expect(must(row.querySelector('[data-testid=connection-label]')).textContent).toBe('Personal API')
  expect(must(row.querySelector('[data-testid=connection-kind]')).textContent).toBe(en['models.kind_anthropic'])
  expect(must(row.querySelector('[data-testid=connection-count]')).textContent).toBe(en['models.count'].replace('{count}', '2'))
  expect(rig.all('connection-machine').map((node) => node.getAttribute('data-id'))).toEqual(['m1', 'm2', 'm3', 'm4'])
})

test('a chip is on unless its machine is listed as off, and pressing it sends setMachine with the opposite', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  expect(chipOf(rig, 'm1').getAttribute('data-on')).toBe('true')
  expect(chipOf(rig, 'm2').getAttribute('data-on')).toBe('false')
  rig.press(chipOf(rig, 'm1'))
  await flush()
  rig.press(chipOf(rig, 'm2'))
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'connection.setMachine', id: ID, machineId: 'm1', on: false },
    { type: 'connection.setMachine', id: ID, machineId: 'm2', on: true },
  ])
})

test('an offline machine is dimmed but still toggles', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  expect(chipOf(rig, 'm3').getAttribute('data-offline')).toBe('true')
  expect(chipOf(rig, 'm1').getAttribute('data-offline')).toBe('false')
  rig.press(chipOf(rig, 'm3'))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.setMachine', id: ID, machineId: 'm3', on: false }])
})

test('a machine whose agent is too old says so and does not toggle', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  const chip = chipOf(rig, 'm4')
  expect(chip.textContent).toContain(en['models.update_agent'])
  expect(chip.getAttribute('data-stale')).toBe('true')
  rig.press(chip)
  await flush()
  expect(rig.intents()).toEqual([])
})

test('a reported model error is shown under the row with the machine name', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  const errors = rig.all('connection-error').map((node) => node.textContent)
  expect(errors.length).toBe(1)
  expect(errors[0]).toContain('pi')
  expect(errors[0]).toContain('provider rejected this key')
})

test('an unknown error code shows the general text', async () => {
  const board = hubBoard()
  const [first, ...rest] = board.machines
  const broken = { ...first, accounts: { claude: [hubAccount({ models: [], error: 'something_new' })] } } as never
  const rig = await controlRig({ dashboard: { ...board, machines: [broken, ...rest] }, section: 'quota' })
  expect(
    rig
      .all('connection-error')
      .map((node) => node.textContent)
      .join(' '),
  ).toContain(en['models.error_unknown'])
})

test('remove asks first, then sends connection.remove with the id', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  openMore(rig, rig.by('connection', 'id', ID))
  const button = must(must(rig.by('connection', 'id', ID)).querySelector<HTMLElement>('[data-testid=connection-remove]'))
  rig.answers.confirm = false
  rig.press(button)
  await flush()
  expect(rig.confirms).toEqual([en['models.remove_confirm'].replace('{name}', 'Personal API')])
  expect(rig.intents()).toEqual([])
  rig.answers.confirm = true
  rig.press(button)
  await flush()
  expect(rig.intents()).toEqual([{ type: 'connection.remove', id: ID, confirm: true }])
})

test('machine-only accounts from before are listed with their machine and removed with account.remove', async () => {
  const [first, ...rest] = machines()
  const old = { id: 'c1', label: 'work-key', isDefault: false, removable: true, api: { kind: 'anthropic', models: MODELS } }
  const board = dashboard({ machines: [{ ...first, accounts: { claude: [...(first?.accounts.claude ?? []), old] } }, ...rest] as never })
  const rig = await controlRig({ dashboard: board, section: 'quota' })
  const row = must(rig.by('connection-only', 'id', 'c1'))
  expect(row.textContent).toContain('work-key')
  expect(row.textContent).toContain(en['models.only_on'].replace('{machine}', 'mac'))
  expect(rig.all('account').map((node) => node.getAttribute('data-id'))).toEqual(['a1', 'a2', 'a3', 'b1'])
  rig.answers.confirm = true
  openMore(rig, row)
  rig.press(must(row.querySelector<HTMLElement>('[data-testid=connection-remove]')))
  await flush()
  expect(rig.intents()).toEqual([{ type: 'account.remove', machineId: 'm1', provider: 'claude', accountId: 'c1', confirm: true }])
})

test('without a connections panel and without old API accounts the section is absent and the rest works', async () => {
  const rig = await controlRig({ dashboard: dashboard(), section: 'quota' })
  expect(rig.all('api-keys').length).toBe(0)
  expect(rig.all('machine').length).toBe(3)
  expect(rig.all('accounts-add').length).toBe(1)
})

test('with a panel but no connections the section says there are none', async () => {
  const rig = await controlRig({ dashboard: dashboard({ connections: [] }), section: 'quota' })
  expect(rig.all('api-keys').length).toBe(1)
  expect(rig.all('connection').length).toBe(0)
  expect(rig.text('api-keys')).toContain(en['models.empty'])
})

test('the sections are titled and the add machine button stays below them', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), section: 'quota' })
  const text = rig.one('quota').textContent.toLowerCase()
  expect(text).toContain(en['models.section_subscriptions'].toLowerCase())
  expect(text).toContain(en['models.section_keys'].toLowerCase())
  const order = [...rig.one('quota').querySelectorAll('[data-testid=subscriptions],[data-testid=api-keys],[data-testid=machine-add]')].map((n) =>
    n.getAttribute('data-testid'),
  )
  expect(order).toEqual(['subscriptions', 'api-keys', 'machine-add'])
})

test('the card summary adds the key count, and keeps the plain text without keys', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), open: true })
  const summary = rig.by('santral-card', 'view', 'quota')?.querySelector('[data-testid=santral-card-summary]')?.textContent
  expect(summary).toBe(en['models.summary_keys'].replace('{accounts}', '4').replace('{keys}', '1'))
  cleanup()
  const plain = await controlRig({ open: true })
  expect(plain.by('santral-card', 'view', 'quota')?.querySelector('[data-testid=santral-card-summary]')?.textContent).toBe(
    en['control.quota_summary'].replace('{accounts}', '4'),
  )
})

test('there is no Models card and no models section', async () => {
  const rig = await controlRig({ dashboard: hubBoard(), open: true })
  expect(rig.all('santral-card').some((card) => card.getAttribute('data-view') === 'models')).toBe(false)
})

test('the texts exist in Turkish and the long label does not push the buttons off screen', async () => {
  setUiLocale('tr')
  const long = 'x'.repeat(120)
  const board = hubBoard()
  const rig = await controlRig({
    dashboard: { ...board, connections: [{ id: ID, kind: 'anthropic', label: long, off: [] }] },
    section: 'quota',
    width: 390,
    locale: 'tr',
  })
  const label = must(rig.one('connection-label'))
  expect(getComputedStyle(label).minWidth).toBe('0px')
  expect(getComputedStyle(must(rig.one('connection-machines'))).flexWrap).toBe('wrap')
  expect(must(rig.one('connection')).querySelectorAll('[data-testid=more]').length).toBe(1)
})
