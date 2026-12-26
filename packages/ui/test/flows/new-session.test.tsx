import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { en, pickAccount, setUiLocale } from '@scherff/client'
import { chip, chipOn, chipTexts, controlRig, dashboard, flush, focus, key, machines, offered, opened, openRow, type, valueOf } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

test('the new session dialog offers machine, favorite, account and an optional name from the dashboard', async () => {
  const rig = await opened()
  expect(chipTexts(rig, 'ns-machine')).toEqual(['mac', 'pi', `old · ${en['control.offline']}`])
  expect(chipTexts(rig, 'ns-fav')).toEqual(['api', 'web'])
  expect(chipTexts(rig, 'ns-acct')).toEqual([`main@x42%`, 'work@x', `old@x${en['control.logged_out']}`])
  expect(chipOn(rig, 'ns-acct')).toBe('a2')
  openRow(rig, 'ns-name')
  expect(rig.one('ns-name').getAttribute('maxlength')).toBe('80')
})

test('changing the machine swaps favorites and accounts', async () => {
  const rig = await opened()
  chip(rig, 'ns-machine', 'm2')
  expect(valueOf(rig, 'ns-fav')).toBe('lab')
  expect(valueOf(rig, 'ns-acct')).toBe('pi@x')
})

test('start sends session.start with the chosen account and a trimmed name and closes the dialog', async () => {
  const rig = await opened()
  chip(rig, 'ns-fav', '/work/web')
  chip(rig, 'ns-acct', 'a1')
  type(rig, 'ns-name', '  fix login  ')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/web', provider: 'claude', accountId: 'a1', name: 'fix login' }])
  expect(rig.all('newses').length).toBe(0)
})

test('an empty name is left out and a longer one is cut to 80 characters', async () => {
  const rig = await opened()
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'a2' }])
  rig.press('ctl-new')
  await flush()
  type(rig, 'ns-name', 'x'.repeat(100))
  rig.press('ns-start')
  await flush()
  expect((rig.intents()[1] as { name: string }).name).toBe('x'.repeat(80))
})

test.each([
  ['no_machine', 200],
  ['offline', 200],
  ['action_stale', 404],
] as const)('the refusal %s is shown from the catalog and keeps the dialog open', async (code, status) => {
  const rig = await opened()
  rig.result.value = { ok: false, code }
  rig.result.status = status
  rig.press('ns-start')
  await flush()
  expect(rig.toasts).toEqual([t('en', code)])
  expect(rig.all('newses').length).toBe(1)
})

test('a machine without account support shows no account choice', async () => {
  const rig = await opened()
  chip(rig, 'ns-machine', 'm3')
  expect(offered(rig, 'ns-acct')).toBe(false)
  expect(rig.all('ns-start').length).toBe(1)
})

test('the start button is disabled while the machine has no favorite', async () => {
  const rig = await opened()
  chip(rig, 'ns-machine', 'm3')
  expect(rig.one('ns-start').getAttribute('aria-disabled')).toBe('true')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([])
})

test('cancel closes the dialog without sending anything', async () => {
  const rig = await opened()
  rig.press('ns-cancel')
  expect(rig.all('newses').length).toBe(0)
  expect(rig.intents()).toEqual([])
})

const FOLDERS = [
  { id: 'f1', name: 'Work', parentId: null },
  { id: 'f2', name: 'Backend', parentId: 'f1' },
  { id: 'f3', name: 'Home', parentId: null },
]

function openedWithFolders(): Promise<ControlRig> {
  return opened({ folders: FOLDERS })
}

test('pressing Enter in the name field starts the session like the start button', async () => {
  const rig = await opened()
  type(rig, 'ns-name', 'quick')
  key(rig, 'ns-name', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'a2', name: 'quick' }])
  expect(rig.all('newses').length).toBe(0)
})

test('Enter on a choice button is left to the button so the keyboard can pick it and starts nothing', async () => {
  const rig = await opened()
  for (const [group, id] of [
    ['ns-machine', 'm2'],
    ['ns-fav', '/work/web'],
    ['ns-acct', 'a1'],
  ] as const) {
    openRow(rig, group)
    const target = [...rig.one(group).querySelectorAll('[data-testid=choice]')].find((node) => node.getAttribute('data-id') === id) as HTMLElement
    key(rig, target, 'Enter')
  }
  await flush()
  expect(rig.intents()).toEqual([])
})

test('Enter on the cancel button does not start a session', async () => {
  const rig = await opened()
  key(rig, 'ns-cancel', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([])
})

test('the folder picker lists every folder by its path and filters as the owner types', async () => {
  const rig = await openedWithFolders()
  expect(rig.all('ns-group').length).toBe(0)
  focus(rig, 'ns-group-search')
  expect(chipTexts(rig, 'ns-group')).toEqual(['Home', 'Work', 'Work / Backend'])
  type(rig, 'ns-group-search', 'back')
  expect(chipTexts(rig, 'ns-group')).toEqual(['Work / Backend'])
  type(rig, 'ns-group-search', 'zzz')
  expect(chipTexts(rig, 'ns-group')).toEqual([])
  expect(rig.one('ns-group').querySelector('[data-testid=nd-none]')?.textContent).toBe(en['new.group_none'])
})

const performs = (rig: ControlRig): { type: string; action: Record<string, unknown>; folderId?: string }[] =>
  rig.fake.calls
    .filter((call) => call.method === 'POST' && call.path === 'intent' && (call.body as { type?: string }).type === 'perform')
    .map((call) => call.body as { type: string; action: Record<string, unknown>; folderId?: string })

test('without a chosen folder the start carries no folder', async () => {
  const rig = await openedWithFolders()
  rig.press('ns-start')
  await flush()
  expect(performs(rig)).toEqual([
    { type: 'perform', action: { type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'a2' } },
  ])
  expect(rig.calls('folders/arrange')).toEqual([])
})

test('a chosen folder travels with the start request and nothing else places the conversation', async () => {
  const rig = await openedWithFolders()
  type(rig, 'ns-group-search', 'home')
  chip(rig, 'ns-group', 'f3')
  rig.press('ns-start')
  await flush()
  expect(performs(rig)).toEqual([
    { type: 'perform', action: { type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'a2' }, folderId: 'f3' },
  ])
  expect(rig.calls('folders/arrange')).toEqual([])
})

test('picking the chosen folder again clears the choice', async () => {
  const rig = await openedWithFolders()
  focus(rig, 'ns-group-search')
  chip(rig, 'ns-group', 'f3')
  expect([...rig.one('ns-group').querySelectorAll('[data-testid=folder-choice]')].map((node) => node.getAttribute('data-id'))).toEqual(['f3'])
  chip(rig, 'ns-group', 'f3')
  expect(rig.all('ns-group').length).toBe(0)
  rig.press('ns-start')
  await flush()
  expect(performs(rig)[0]).not.toHaveProperty('folderId')
})

test('the dialog can be opened from outside the santral', async () => {
  const rig = await controlRig({ open: false })
  rig.press('ctl-open')
  rig.press('santral-close')
  expect(rig.all('santral').length).toBe(0)
})

test('the preselected account is the remembered one, else the default, else the first logged in one when the default is logged out', () => {
  const main = { id: 'a1', label: 'main@x', isDefault: true, removable: false }
  const work = { id: 'a2', label: 'work@x', isDefault: false, removable: true }
  const out = { ...main, loggedOut: true as const }
  expect(pickAccount([main, { ...work, last: true as const }])).toBe('a2')
  expect(pickAccount([main, work])).toBe('a1')
  expect(pickAccount([out, work])).toBe('a2')
  expect(pickAccount([out, { ...work, loggedOut: true as const }])).toBe('a1')
  expect(pickAccount([out, { ...work, last: true as const }])).toBe('a2')
})

const API = 'api:'

const API_MODELS = [
  { id: 'model-a', label: 'Model A' },
  { id: 'model-b', label: 'Model B' },
]

function withApi(models = API_MODELS, error?: string) {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  const api = { id: 'c1', label: 'work-key', isDefault: false, removable: true, api: { kind: 'anthropic', models, ...(error === undefined ? {} : { error }) } }
  return dashboard({ machines: [{ ...first, connections: true, accounts: { claude: [...(first.accounts.claude ?? []), api] } }, ...rest] as never })
}

test('a machine with an API connection offers API / Local after its agents and keeps the connection out of the accounts', async () => {
  const rig = await opened({ dashboard: withApi() })
  expect(chipTexts(rig, 'ns-provider')).toEqual(['Claude', en['new.api']])
  expect(chipOn(rig, 'ns-provider')).toBe('claude')
  expect(chipTexts(rig, 'ns-acct')).not.toContain('work-key')
  expect(chipOn(rig, 'ns-acct')).toBe('a2')
  expect(offered(rig, 'ns-model')).toBe(false)
  expect(rig.all('ns-paid').length).toBe(0)
})

test('API / Local asks for a model instead of an account and starts the agent that holds the connection', async () => {
  const rig = await opened({ dashboard: withApi() })
  chip(rig, 'ns-provider', API)
  expect(offered(rig, 'ns-acct')).toBe(false)
  expect(valueOf(rig, 'ns-model')).toBe('Model A')
  expect(rig.text('ns-model-note')).toBe('work-key')
  expect(rig.text('ns-paid')).toBe(en['models.paid'])
  expect(chipTexts(rig, 'ns-model')).toEqual(['Model A', 'Model B'])
  chip(rig, 'ns-model', '["c1","model-b"]')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'c1', model: 'model-b' }])
})

test('going back to an agent sends its account and no model', async () => {
  const rig = await opened({ dashboard: withApi() })
  chip(rig, 'ns-provider', API)
  chip(rig, 'ns-provider', 'claude')
  expect(offered(rig, 'ns-model')).toBe(false)
  expect(rig.all('ns-paid').length).toBe(0)
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'a2' }])
})

test('an API connection without models disables start and says why', async () => {
  const rig = await opened({ dashboard: withApi([], 'connection_unreachable') })
  chip(rig, 'ns-provider', API)
  expect(rig.one('ns-start').getAttribute('aria-disabled')).toBe('true')
  expect(rig.text('ns-no-models')).toContain('work-key')
  expect(rig.text('ns-no-models')).toContain(en['models.no_models'])
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([])
})

test('models are grouped by connection, a failing connection keeps its reason and the first working one is picked', async () => {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  const hub = (id: string, label: string, api: object) => ({ id, label, isDefault: false, removable: false, api: { hub: true, ...api } })
  const claude = [
    ...(first.accounts.claude ?? []),
    hub('c0', 'Office', { kind: 'openai', models: [], error: 'connection_unreachable' }),
    hub('c1', 'Personal API', { kind: 'anthropic', models: API_MODELS }),
    hub('c2', 'Home', { kind: 'openai', models: [{ id: 'model-a', label: 'Model A' }] }),
  ]
  const rig = await opened({ dashboard: dashboard({ machines: [{ ...first, hubConnections: true, accounts: { claude } }, ...rest] as never }) })
  chip(rig, 'ns-provider', API)
  expect(rig.text('ns-model-note')).toBe('Personal API')
  openRow(rig, 'ns-model')
  expect(rig.all('choice-group').map((node) => node.textContent)).toEqual(['Office', 'Personal API', 'Home'])
  expect(rig.text('choice-blocked')).toContain(en['models.no_models'])
  chip(rig, 'ns-model', '["c2","model-a"]')
  expect(rig.text('ns-model-note')).toBe('Home')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'c2', model: 'model-a' }])
})

test('one row is open at a time and picking closes it', async () => {
  const rig = await opened()
  rig.press('ns-fav-toggle')
  expect(rig.all('ns-fav').length).toBe(1)
  rig.press('ns-machine-toggle')
  expect([rig.all('ns-fav').length, rig.all('ns-machine').length]).toEqual([0, 1])
  chip(rig, 'ns-machine', 'm2')
  expect(rig.all('ns-machine').length).toBe(0)
  expect(valueOf(rig, 'ns-machine')).toBe('pi')
})

test('the name and the folder show on their closed row', async () => {
  const rig = await openedWithFolders()
  expect(valueOf(rig, 'ns-details')).toBe(en['new.optional'])
  type(rig, 'ns-name', 'fix login')
  focus(rig, 'ns-group-search')
  chip(rig, 'ns-group', 'f3')
  expect(valueOf(rig, 'ns-details')).toBe('fix login · Home')
})

test('an account close to its limit is marked with its fullest window', async () => {
  const [first, ...rest] = machines()
  const claude = [{ id: 'a1', label: 'main@x', isDefault: true, removable: false, usage: { fiveHour: { utilization: 12 }, sevenDay: { utilization: 91 } } }]
  const rig = await opened({ dashboard: dashboard({ machines: [{ ...first, accounts: { claude } }, ...rest] as never }) })
  expect(rig.text('ns-acct-note')).toBe('91%')
})
