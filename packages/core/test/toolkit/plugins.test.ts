import { expect } from 'bun:test'
import { AgentCommandError } from '@scherff/protocol'
import type { CommandHandlers, MemoryStatus, ToolkitPlugin } from '@scherff/protocol'
import type { ToolkitPluginDraft, ToolkitPluginPanel } from '@scherff/sdk'
import { loadToolkit } from '../../src/index'
import { controlRig } from '../control/support'
import type { ControlRig } from '../control/support'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'

const config = { agent: { path: '/agent', url: 'wss://hub.example/agent' } }
const SHA = 'a'.repeat(64)
const SECRET = 'literal-client-value'
const source = { url: 'https://github.com/me/tools' }

const plugin: ToolkitPlugin = {
  name: 'tools',
  version: '1.0.0',
  origin: { url: source.url, commit: 'c'.repeat(40) },
  parts: [
    { kind: 'skill', name: 'lint', path: 'skills/lint', state: 'new' },
    { kind: 'skill', name: 'mine', path: 'skills/mine', state: 'clash' },
    { kind: 'command', name: 'ship', path: 'commands/ship.md', state: 'new' },
  ],
  servers: [
    { name: 'docs', entry: { kind: 'remote', upstreamUrl: 'https://docs.example/mcp', headers: { 'X-Client': SECRET } }, unset: ['Authorization'] },
    { name: 'local', entry: { kind: 'stdio', command: 'npx', args: ['-y', 'thing'], env: {} }, unset: ['KEY'] },
    { name: 'plain', entry: { kind: 'remote', upstreamUrl: 'http://plain.example/mcp', headers: {} }, unset: [] },
    { name: 'rooted', unset: [], reason: 'needs_folder' },
  ],
  ignored: ['hooks'],
}

const memory = (over: Partial<MemoryStatus> = {}): MemoryStatus => ({
  state: 'synced',
  folder: '/h/.claude',
  conflictPaths: [],
  secretPaths: [],
  missingShared: [],
  blockedPaths: [],
  blockers: [],
  skillBlockers: [],
  ...over,
})

const applied: CommandHandlers = {
  pluginRead: () => ({ kind: 'plugin', plugin }),
  pluginApply: (args) => ({ parts: args.parts.map(({ kind, name }) => ({ kind, name, sha256: SHA })), kept: [] }),
}

async function rig(env: StoreEnv, handlers: CommandHandlers = {}, status = memory()): Promise<ControlRig> {
  const r = await controlRig(env, { config })
  await r.up('mac', { toolkit: true, toolkitPlugins: true, memory: true, handlers: { ...applied, ...handlers } })
  r.agents.mac?.send({ type: 'memoryStatus', status })
  await until(() => r.links.memoryOf('mac') !== undefined)
  return r
}

async function panelOf(r: ControlRig): Promise<ToolkitPluginPanel> {
  const { plugins } = await r.control.toolkit.panel()
  if (plugins === undefined) throw new Error('no plugins')
  return plugins
}

const draftOf = async (r: ControlRig): Promise<ToolkitPluginDraft | undefined> => (await panelOf(r)).draft
const read = (r: ControlRig) => r.act({ type: 'toolkitPlugin.read', machineId: 'mac', source })
const lint = { kind: 'skill' as const, name: 'lint' }

eachStore('reading shows the parts and servers without any value', async (env) => {
  const r = await rig(env)
  expect(await read(r)).toEqual({ ok: true })
  expect(r.commands('mac', 'pluginRead')).toEqual([{ name: 'pluginRead', args: { source, owned: [] } }])
  const draft = await draftOf(r)
  expect(draft).toMatchObject({ state: 'ready', machineId: 'mac', files: 'ok', plugin: { name: 'tools', ignored: ['hooks'] } })
  expect(draft?.plugin?.servers).toEqual([
    { name: 'docs', kind: 'remote', target: 'https://docs.example/mcp', unset: ['Authorization'], state: 'new' },
    { name: 'local', kind: 'stdio', target: 'npx -y thing', unset: ['KEY'], state: 'new' },
    { name: 'plain', kind: 'remote', target: 'http://plain.example/mcp', unset: [], state: 'unsupported', reason: 'transport' },
    { name: 'rooted', target: '', unset: [], state: 'unsupported', reason: 'needs_folder' },
  ])
  expect(JSON.stringify([await r.control.dashboard.state(), await r.store.events.after(0, 100_000)])).not.toContain(SECRET)
})

eachStore('adding copies the chosen parts, lists the chosen servers and remembers both', async (env) => {
  const r = await rig(env)
  await read(r)
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [lint], servers: ['docs', 'local'] })).toEqual({ ok: true })
  expect(r.commands('mac', 'pluginApply')).toEqual([
    { name: 'pluginApply', args: { origin: plugin.origin, parts: [{ ...lint, path: 'skills/lint' }], owned: [] } },
  ])
  expect(await loadToolkit(r.store.settings)).toEqual([
    { id: 'docs', name: 'docs', kind: 'remote', upstreamUrl: 'https://docs.example/mcp', auth: 'header', headerNames: ['X-Client', 'Authorization'] },
    { id: 'local', name: 'local', kind: 'stdio', command: 'npx', args: ['-y', 'thing'], envNames: ['KEY'], machines: 'all' },
  ])
  expect(await r.control.toolkit.secrets.names('docs')).toEqual(['X-Client'])
  expect(await panelOf(r)).toEqual({
    installed: [
      {
        id: 'tools',
        name: 'tools',
        version: '1.0.0',
        source,
        commit: plugin.origin.commit,
        parts: [{ ...lint, sha256: SHA }],
        servers: ['docs', 'local'],
      },
    ],
  })
  expect(await r.notices()).toContainEqual({ code: 'toolkit_plugin_added', params: { name: 'tools' } })
})

eachStore('only what was shown as possible can be added', async (env) => {
  const r = await rig(env)
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [lint], servers: [] })).toMatchObject({ code: 'plugin_no_draft' })
  await read(r)
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [], servers: [] })).toMatchObject({ code: 'plugin_nothing_chosen' })
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [{ kind: 'skill', name: 'mine' }], servers: [] })).toMatchObject({
    code: 'plugin_changed_since_read',
  })
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [], servers: ['rooted'] })).toMatchObject({ code: 'plugin_changed_since_read' })
  await r.act({
    type: 'toolkit.save',
    entry: { id: 'x', name: 'docs', kind: 'remote', upstreamUrl: 'https://other.example/mcp', auth: 'none', headerNames: [] },
  })
  expect((await draftOf(r))?.plugin?.servers[0]?.state).toBe('taken')
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [], servers: ['docs'] })).toMatchObject({ code: 'plugin_changed_since_read' })
  expect(r.commands('mac', 'pluginApply')).toEqual([])
})

eachStore('servers alone need no shared memory and touch no files', async (env) => {
  const r = await rig(env, {}, memory({ state: 'off' }))
  await read(r)
  expect((await draftOf(r))?.files).toBe('not_synced')
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [], servers: ['docs'] })).toEqual({ ok: true })
  expect(r.commands('mac', 'pluginApply')).toEqual([])
  expect(await r.act({ type: 'toolkitPlugin.remove', id: 'tools', confirm: true })).toEqual({ ok: true })
  expect(await loadToolkit(r.store.settings)).toEqual([])
})

eachStore('a failure on the machine names it, changes nothing and keeps what was read', async (env) => {
  const r = await rig(env, {
    pluginApply: () => {
      throw new AgentCommandError({ code: 'plugin_part_taken', params: { name: 'lint' } })
    },
  })
  await read(r)
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [lint], servers: ['docs'] })).toMatchObject({
    ok: false,
    code: 'plugin_part_taken',
    params: { name: 'lint' },
  })
  expect(await loadToolkit(r.store.settings)).toEqual([])
  expect(await panelOf(r)).toMatchObject({ installed: [], draft: { state: 'ready' } })
})

eachStore('reading the same source again is an update that knows what it owns', async (env) => {
  const kept = [{ kind: 'command' as const, name: 'ship' }]
  const r = await rig(env)
  await read(r)
  await r.act({ type: 'toolkitPlugin.apply', parts: [lint, { kind: 'command', name: 'ship' }], servers: ['docs'] })
  await r.down('mac')
  await r.up('mac', {
    toolkit: true,
    toolkitPlugins: true,
    memory: true,
    handlers: { ...applied, pluginApply: () => ({ parts: [{ ...lint, sha256: 'b'.repeat(64) }], kept }) },
  })
  await read(r)
  const owned = [
    { ...lint, sha256: SHA },
    { kind: 'command', name: 'ship', sha256: SHA },
  ]
  expect(r.commands('mac', 'pluginRead').at(-1)).toMatchObject({ args: { owned } })
  expect(await draftOf(r)).toMatchObject({ id: 'tools', plugin: { servers: [{ name: 'docs', state: 'have' }, {}, {}, {}] } })
  expect(await r.act({ type: 'toolkitPlugin.apply', parts: [lint], servers: [] })).toEqual({ ok: true })
  expect((await panelOf(r)).installed).toMatchObject([
    {
      id: 'tools',
      parts: [
        { ...lint, sha256: 'b'.repeat(64) },
        { ...kept[0], sha256: SHA },
      ],
      servers: ['docs'],
    },
  ])
  expect(await r.notices()).toContainEqual({ code: 'toolkit_plugin_kept', params: { name: 'tools', items: 'ship' } })
})

eachStore('removing asks first, needs a machine in sync and takes the copies and servers away', async (env) => {
  const r = await rig(env)
  await read(r)
  await r.act({ type: 'toolkitPlugin.apply', parts: [lint], servers: ['docs'] })
  expect(await r.act({ type: 'toolkitPlugin.remove', id: 'tools', confirm: false })).toMatchObject({ code: 'remove_confirm' })
  r.agents.mac?.send({ type: 'memoryStatus', status: memory({ state: 'conflict' }) })
  await until(() => r.links.memoryOf('mac')?.state === 'conflict')
  expect(await r.act({ type: 'toolkitPlugin.remove', id: 'tools', confirm: true })).toMatchObject({ code: 'plugin_no_machine' })
  r.agents.mac?.send({ type: 'memoryStatus', status: memory() })
  await until(() => r.links.memoryOf('mac')?.state === 'synced')
  expect(await r.act({ type: 'toolkitPlugin.remove', id: 'tools', confirm: true })).toEqual({ ok: true })
  expect(r.commands('mac', 'pluginApply').at(-1)).toMatchObject({ args: { parts: [], owned: [{ ...lint, sha256: SHA }] } })
  expect(await panelOf(r)).toEqual({ installed: [] })
  expect(await loadToolkit(r.store.settings)).toEqual([])
  expect(await r.control.toolkit.secrets.names('docs')).toEqual([])
})

eachStore('a marketplace stays open when one of its plugins cannot be read, and cancel drops a late answer', async (env) => {
  const market = { name: 'shop', plugins: [{ name: 'tools', description: '', supported: true }] }
  let release: () => void = () => undefined
  const late = new Promise<void>((resolve) => {
    release = resolve
  })
  const r = await rig(env, {
    pluginRead: async (args) => {
      if (args.source.plugin === undefined) return { kind: 'market', market }
      if (args.source.plugin === 'slow') await late
      else throw new AgentCommandError({ code: 'plugin_unreachable', params: { url: 'https://x' } })
      return { kind: 'plugin', plugin }
    },
  })
  await read(r)
  expect(await draftOf(r)).toMatchObject({ market })
  const failed = await r.act({ type: 'toolkitPlugin.read', machineId: 'mac', source: { ...source, plugin: 'tools' } })
  expect(failed).toMatchObject({ ok: false, code: 'plugin_unreachable', params: { url: 'https://x' } })
  expect(await draftOf(r)).toMatchObject({ state: 'ready', market })
  const slow = r.act({ type: 'toolkitPlugin.read', machineId: 'mac', source: { ...source, plugin: 'slow' } })
  await until(async () => (await draftOf(r))?.state === 'reading')
  expect(await read(r)).toMatchObject({ code: 'plugin_busy' })
  await r.act({ type: 'toolkitPlugin.cancel' })
  release()
  await slow
  expect(await draftOf(r)).toBeUndefined()
})

eachStore('a machine with an old agent is refused', async (env) => {
  const r = await controlRig(env, { config })
  await r.up('mac', { toolkit: true })
  expect(await read(r)).toMatchObject({ code: 'toolkit_no_machine_support' })
  expect((await r.control.dashboard.state()).machines[0]?.toolkitPlugins).toBeUndefined()
})
