import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { en, installCommand, setUiLocale, tr } from '@scherff/client'
import { controlRig, dashboard, flush, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const TOKEN = 'tok-123'
const AGENT_URL = 'wss://hub.example.test/agent'
const AGENT_PATH = '/agent'

async function issued(rig: ControlRig, name = 'laptop', id = name): Promise<void> {
  rig.result.value = { ok: true, issued: { machineId: id, token: TOKEN, agentPath: AGENT_PATH, agentUrl: AGENT_URL } }
  rig.press('ctl-machine')
  await flush()
  type(rig, 'am-name', `  ${name}  `)
  rig.press('am-create')
  await flush()
}

test('the add machine button opens a name dialog and create sends machine.add with the trimmed name', async () => {
  const rig = await controlRig()
  rig.press('ctl-machine')
  await flush()
  expect(rig.one('am-name').getAttribute('maxlength')).toBe('80')
  expect(rig.one('am-create').getAttribute('aria-disabled')).toBe('true')
  expect(rig.text('am-prereq')).toBe(en['machine.prereq'])
  await issued(rig)
  expect(rig.intents()).toEqual([{ type: 'machine.add', name: 'laptop' }])
})

test('the token is shown with a copy button, a once only warning and the install commands for this hub', async () => {
  const copied: string[] = []
  const rig = await controlRig({
    host: {
      hub: { origin: 'https://hub.example.test', auth: 'cookie' },
      copy: (text) => {
        copied.push(text)
        return Promise.resolve()
      },
    },
  })
  await issued(rig)
  expect(rig.text('am-warning')).toBe(en['machine.token_warning'])
  expect(rig.text('am-token-text')).toBe(TOKEN)
  expect(rig.all('am-read').length).toBe(0)
  expect(rig.text('am-prereq')).toBe(en['machine.prereq'])
  expect(rig.text('am-install-text')).toBe(
    'curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://hub.example.test/agent SCHERFF_MACHINE=laptop SCHERFF_FOLDER="$HOME/code" SCHERFF_REPOS="$HOME/code" sh',
  )
  rig.press('am-token-copy')
  await flush()
  rig.press('am-install-copy')
  await flush()
  expect(copied).toEqual([TOKEN, rig.text('am-install-text')])
  expect(rig.text('am-token-copy')).toBe(en['machine.copied'])
})

test('a copy that is refused says so beside the text', async () => {
  const rig = await controlRig({ host: { copy: () => Promise.reject(new Error('denied')) } })
  await issued(rig)
  rig.press('am-token-copy')
  await flush()
  expect(rig.text('am-token-failed')).toBe(en['machine.copy_failed'])
})

test('done closes the dialog and the token is gone when it is opened again', async () => {
  const rig = await controlRig()
  await issued(rig)
  rig.press('am-done')
  await flush()
  expect(rig.all('addmachine').length).toBe(0)
  rig.press('ctl-machine')
  await flush()
  expect(rig.all('am-token').length).toBe(0)
  expect(rig.all('am-name').length).toBe(1)
})

test('a refused name shows the notice and keeps the form', async () => {
  const rig = await controlRig()
  rig.result.value = { ok: false, code: 'invalid_command', params: { field: 'name' } }
  rig.press('ctl-machine')
  await flush()
  type(rig, 'am-name', 'x')
  rig.press('am-create')
  await flush()
  expect(rig.toasts).toEqual([t('en', 'invalid_command', { field: 'name' })])
  expect(rig.all('am-name').length).toBe(1)
})

test('a reply without a token is a failure, not a blank result', async () => {
  const rig = await controlRig()
  rig.result.value = { ok: true }
  rig.press('ctl-machine')
  await flush()
  type(rig, 'am-name', 'x')
  rig.press('am-create')
  await flush()
  expect(rig.toasts).toEqual([en['chat.action_failed']])
  expect(rig.all('am-token').length).toBe(0)
})

test('with no machines the sessions screen explains it and offers the same button', async () => {
  const rig = await controlRig({ dashboard: dashboard({ sessions: [], machines: [] }), section: 'sessions' })
  expect(rig.text('no-machines-hint')).toBe(en['machine.empty_hint'])
  rig.press('machine-add')
  await flush()
  expect(rig.all('addmachine').length).toBe(1)
})

test('with machines and no sessions the plain empty text stays', async () => {
  const rig = await controlRig({ dashboard: dashboard({ sessions: [] }), section: 'sessions' })
  expect(rig.all('no-machines').length).toBe(0)
  expect(rig.text('none')).toBe(en['control.no_sessions'])
})

test('the machines screen has the add button', async () => {
  const rig = await controlRig({ section: 'quota' })
  expect(rig.all('machine-add').length).toBe(1)
})

test('the texts follow the panel language', async () => {
  const rig = await controlRig({ locale: 'tr' })
  expect(rig.text('ctl-machine')).toBe(tr['machine.add'])
  rig.press('ctl-machine')
  await flush()
  expect(rig.text('addmachine-title')).toBe(tr['machine.title'])
})

test('the install command uses the machine id the hub returned and the agent url it computed', async () => {
  const rig = await controlRig()
  await issued(rig, 'My Laptop', 'my-laptop')
  expect(rig.text('am-install-text')).toBe(
    'curl -fsSL https://raw.githubusercontent.com/scherff-hq/scherff/main/install.sh | SCHERFF_HUB_URL=wss://hub.example.test/agent SCHERFF_MACHINE=my-laptop SCHERFF_NAME=\'My Laptop\' SCHERFF_FOLDER="$HOME/code" SCHERFF_REPOS="$HOME/code" sh',
  )
})

test('install commands quote odd names and take the agent url as given', () => {
  const issuedMachine = { machineId: 'its-mine', token: TOKEN, agentPath: '/agent', agentUrl: 'ws://localhost:8080/custom' }
  expect(installCommand(issuedMachine, "it's mine", 'https://page.example.test')).toContain(
    "SCHERFF_HUB_URL=ws://localhost:8080/custom SCHERFF_MACHINE=its-mine SCHERFF_NAME='it'\\''s mine' ",
  )
  expect(installCommand({ ...issuedMachine, machineId: 'a' }, 'a', 'https://page.example.test')).not.toContain('SCHERFF_NAME')
})

test('without an agent url the command uses the page origin and the configured path', () => {
  const bare = { machineId: 'a', token: TOKEN, agentPath: '/hub' }
  expect(installCommand(bare, 'a', 'https://hub.example.test')).toContain('SCHERFF_HUB_URL=wss://hub.example.test/hub ')
  expect(installCommand(bare, 'a', 'http://hub.example.test:7788')).toContain('SCHERFF_HUB_URL=ws://hub.example.test:7788/hub ')
})

test('a name that already exists shows its notice in both languages and keeps the form', async () => {
  const rig = await controlRig()
  rig.result.value = { ok: false, code: 'machine_exists', params: { name: 'laptop' } }
  rig.press('ctl-machine')
  await flush()
  type(rig, 'am-name', 'laptop')
  rig.press('am-create')
  await flush()
  expect(rig.toasts).toEqual([t('en', 'machine_exists', { name: 'laptop' })])
  expect(t('en', 'machine_exists', { name: 'laptop' })).toContain('already exists')
  expect(t('tr', 'machine_exists', { name: 'laptop' })).not.toBe(t('en', 'machine_exists', { name: 'laptop' }))
  expect(rig.all('am-name').length).toBe(1)
})

test('the add machine dialog says the machine gets the hub memory and handoff settings', async () => {
  const rig = await controlRig()
  rig.press('ctl-machine')
  await flush()
  expect(rig.text('am-memory')).toBe(en['machine.memory_note'])
  await issued(rig)
  expect(rig.text('am-memory')).toBe(en['machine.memory_note'])
})
