import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { en, pickAccount, setUiLocale } from '@scherff/client'
import { chip, chipOn, chipTexts, controlRig, dashboard, flush, focus, key, machines, opened, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

test('the new session dialog offers machine, favorite, account and an optional name from the dashboard', async () => {
  const rig = await opened()
  expect(chipTexts(rig, 'ns-machine')).toEqual(['mac', 'pi', `old · ${en['control.offline']}`])
  expect(chipTexts(rig, 'ns-fav')).toEqual(['api', 'web'])
  expect(chipTexts(rig, 'ns-acct')).toEqual(['main@x', 'work@x', `old@x · ${en['control.logged_out']}`])
  expect(chipOn(rig, 'ns-acct')).toBe('a2')
  expect(rig.one('ns-name').getAttribute('maxlength')).toBe('80')
})

test('changing the machine swaps favorites and accounts', async () => {
  const rig = await opened()
  chip(rig, 'ns-machine', 'm2')
  expect(chipTexts(rig, 'ns-fav')).toEqual(['lab'])
  expect(chipTexts(rig, 'ns-acct')).toEqual(['pi@x'])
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
  expect(rig.all('ns-acct').length).toBe(0)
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

test('an API account is never preselected', async () => {
  const rig = await opened({ dashboard: withApi() })
  expect(chipTexts(rig, 'ns-acct')).toContain('work-key')
  expect(chipOn(rig, 'ns-acct')).toBe('a2')
  expect(rig.all('ns-model').length).toBe(0)
  expect(rig.all('ns-paid').length).toBe(0)
})

test('choosing an API account shows its models and the paid note, and start sends the chosen model', async () => {
  const rig = await opened({ dashboard: withApi() })
  chip(rig, 'ns-acct', 'c1')
  expect(chipTexts(rig, 'ns-model')).toEqual(['Model A', 'Model B'])
  expect(chipOn(rig, 'ns-model')).toBe('model-a')
  expect(rig.text('ns-paid')).toBe(en['models.paid'])
  expect(rig.one('ns-paid').compareDocumentPosition(rig.one('ns-model')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  chip(rig, 'ns-model', 'model-b')
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: 'c1', model: 'model-b' }])
})

test('choosing a subscription account hides the model and the note and sends no model', async () => {
  const rig = await opened({ dashboard: withApi() })
  chip(rig, 'ns-acct', 'c1')
  chip(rig, 'ns-acct', 'a1')
  expect(rig.all('ns-model').length).toBe(0)
  expect(rig.all('ns-paid').length).toBe(0)
  rig.press('ns-start')
  await flush()
  expect('model' in (rig.intents()[0] as object)).toBe(false)
})

test('an API account without models disables start and says why', async () => {
  const rig = await opened({ dashboard: withApi([], 'connection_unreachable') })
  chip(rig, 'ns-acct', 'c1')
  expect(rig.one('ns-start').getAttribute('aria-disabled')).toBe('true')
  expect(rig.text('ns-no-models')).toContain(en['models.no_models'])
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([])
})

test('a hub connection on the machine is listed like any API account, with its models', async () => {
  const [first, ...rest] = machines()
  if (first === undefined) throw new Error('no machine')
  const hub = { id: '0a1b2c3d', label: 'Personal API', isDefault: false, removable: false, api: { kind: 'anthropic', hub: true, models: API_MODELS } }
  const rig = await opened({
    dashboard: dashboard({ machines: [{ ...first, hubConnections: true, accounts: { claude: [...(first.accounts.claude ?? []), hub] } }, ...rest] as never }),
  })
  expect(chipTexts(rig, 'ns-acct')).toContain('Personal API')
  chip(rig, 'ns-acct', '0a1b2c3d')
  expect(chipTexts(rig, 'ns-model')).toEqual(['Model A', 'Model B'])
  rig.press('ns-start')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'session.start', machineId: 'm1', cwd: '/work/api', provider: 'claude', accountId: '0a1b2c3d', model: 'model-a' }])
})
