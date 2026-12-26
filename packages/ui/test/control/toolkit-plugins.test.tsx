import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, fireEvent } from '@testing-library/react'
import { en, setUiLocale, sourceOf } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { controlRig, dashboard, flush, openDetails } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

type Plugins = NonNullable<NonNullable<DashboardState['toolkit']>['plugins']>
type Draft = NonNullable<Plugins['draft']>

const source = { url: 'https://github.com/me/tools' }
const SHA = 'a'.repeat(64)

const PLUGIN: NonNullable<Draft['plugin']> = {
  name: 'tools',
  version: '1.0.0',
  origin: { url: source.url, commit: 'c'.repeat(40) },
  parts: [
    { kind: 'skill', name: 'lint', path: 'skills/lint', state: 'new', description: 'Checks the code' },
    { kind: 'skill', name: 'rooted', path: 'skills/rooted', state: 'unsupported', reason: 'needs_folder' },
    { kind: 'command', name: 'ship', path: 'commands/ship.md', state: 'new' },
  ],
  servers: [
    { name: 'docs', kind: 'remote', target: 'https://docs.example/mcp', unset: ['Authorization'], state: 'new' },
    { name: 'mine', kind: 'stdio', target: 'npx x', unset: [], state: 'taken' },
  ],
  ignored: ['hooks'],
}

const draft = (over: Partial<Draft> = {}): Draft => ({ state: 'ready', machineId: 'm1', source, files: 'ok', plugin: PLUGIN, ...over })

async function opened(plugins: Plugins, able = true): Promise<ControlRig> {
  const base = dashboard({ toolkit: { entries: [], issued: [], plugins } })
  const machines = base.machines.map((machine) => (able && machine.id === 'm1' ? { ...machine, toolkitPlugins: true as const } : machine))
  const rig = await controlRig({ dashboard: { ...base, machines } })
  await rig.show('toolkit')
  openDetails(rig)
  return rig
}

function type(rig: ControlRig, id: string, text: string): void {
  act(() => {
    fireEvent.change(rig.one(id), { target: { value: text } })
  })
}

const part = (rig: ControlRig, id: string): HTMLElement => {
  const found = rig.all('plugin-part').find((node) => node.getAttribute('data-id') === id)
  if (found === undefined) throw new Error(`no part ${id}`)
  return found
}

test('an address is understood in its usual forms and anything else is refused', () => {
  expect(sourceOf(' me/tools ')).toEqual({ url: 'https://github.com/me/tools' })
  expect(sourceOf('https://github.com/me/tools/tree/v2')).toEqual({ url: 'https://github.com/me/tools', ref: 'v2' })
  expect(sourceOf('https://git.example/a/b.git')).toEqual({ url: 'https://git.example/a/b.git' })
  for (const bad of ['', 'tools', 'http://x.example/a', 'git@github.com:me/tools', 'https://me:pw@x.example/a']) expect(sourceOf(bad)).toBeUndefined()
})

test('the form checks the address and asks the machine to read it', async () => {
  const rig = await opened({ installed: [] })
  rig.press('plugin-add')
  type(rig, 'plugin-address', 'nonsense')
  rig.press('plugin-read')
  await flush()
  expect(rig.one('plugin-error').textContent).toBe(en['plug.invalid_address'])
  expect(rig.intents()).toEqual([])
  type(rig, 'plugin-address', 'me/tools')
  rig.press('plugin-read')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkitPlugin.read', machineId: 'm1', source }])
})

test('possible parts come ticked, impossible ones say why, and only the ticked ones are sent', async () => {
  const rig = await opened({ installed: [], draft: draft() })
  expect(part(rig, 'skill lint').textContent).toContain('Checks the code')
  expect(part(rig, 'skill rooted').textContent).toContain(en['plug.why_needs_folder'])
  expect(part(rig, 'skill rooted').getAttribute('data-on')).toBe('false')
  expect(part(rig, 'server mine').textContent).toContain(en['plug.state_clash'])
  expect(part(rig, 'server docs').textContent).toContain('Authorization')
  expect(rig.one('plugin-ignored').textContent).toContain('hooks')
  rig.press(part(rig, 'command ship'))
  rig.press('plugin-apply')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkitPlugin.apply', parts: [{ kind: 'skill', name: 'lint' }], servers: ['docs'] }])
})

test('without a shared memory only servers can be ticked', async () => {
  const rig = await opened({ installed: [], draft: draft({ files: 'not_synced' }) })
  expect(rig.one('plugin-files').textContent).toBe(en['plug.files_not_synced'])
  rig.press('plugin-apply')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkitPlugin.apply', parts: [], servers: ['docs'] }])
})

test('an update keeps what was chosen before and leaves new things unticked', async () => {
  const parts = [{ ...PLUGIN.parts[0], state: 'update' as const }, PLUGIN.parts[2]] as typeof PLUGIN.parts
  const rig = await opened({ installed: [], draft: draft({ id: 'tools', plugin: { ...PLUGIN, parts } }) })
  expect(part(rig, 'skill lint').getAttribute('data-on')).toBe('true')
  expect(part(rig, 'command ship').getAttribute('data-on')).toBe('false')
  expect(part(rig, 'server docs').getAttribute('data-on')).toBe('false')
  expect(rig.one('plugin-apply').textContent).toBe(en['plug.apply_update'])
})

test('a marketplace is searched and one of its plugins is opened', async () => {
  const plugins = Array.from({ length: 40 }, (_, at) => ({ name: `p${String(at)}`, description: at === 39 ? 'special' : '', supported: at !== 0 }))
  const rig = await opened({ installed: [], draft: { state: 'ready', machineId: 'm1', source, files: 'ok', market: { name: 'shop', plugins } } })
  expect(rig.all('plugin-offer')).toHaveLength(30)
  expect(rig.one('plugin-more').textContent).toContain('10')
  type(rig, 'plugin-search', 'SPECIAL')
  expect(rig.all('plugin-offer')).toHaveLength(1)
  rig.press('plugin-open')
  await flush()
  expect(rig.intents()).toEqual([{ type: 'toolkitPlugin.read', machineId: 'm1', source: { ...source, plugin: 'p39' } }])
})

test('an added plugin can look for an update and is removed only after a confirmation', async () => {
  const installed = [
    { id: 'tools', name: 'tools', source, commit: 'c'.repeat(40), parts: [{ kind: 'skill' as const, name: 'lint', sha256: SHA }], servers: [] },
  ]
  const rig = await opened({ installed })
  rig.press('plugin-update')
  await flush()
  rig.answers.confirm = false
  rig.press('plugin-remove')
  await flush()
  rig.answers.confirm = true
  rig.press('plugin-remove')
  await flush()
  expect(rig.intents()).toEqual([
    { type: 'toolkitPlugin.read', machineId: 'm1', source },
    { type: 'toolkitPlugin.remove', id: 'tools', confirm: true },
  ])
})

test('with only old agents nothing can be added', async () => {
  const rig = await opened({ installed: [] }, false)
  expect(rig.all('plugin-add')).toHaveLength(0)
  expect(rig.one('plugin-no-machine').textContent).toBe(en['plug.no_machine'])
})
