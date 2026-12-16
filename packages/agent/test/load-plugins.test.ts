import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { loadAgentPlugins } from '../src/load-plugins'
import { agentConfigSchema } from '../src/index'
import { writeFakeAgentPlugin, writeModuleWithout } from './support/fake-agent-plugin'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, shortDir, tempDir } from './support/sessions'
import { startAgent } from '../src/main'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  cleanupDirs()
})

function hub(): HubDouble {
  const double = startHubDouble()
  cleanups.push(() => {
    double.stop()
  })
  return double
}

describe('plugins in the agent config', () => {
  const base = { hubUrl: 'ws://127.0.0.1:1', machineId: 'laptop', token: 't', name: 'Laptop' }

  test('plugins default to an empty list and accept module and options', () => {
    expect(agentConfigSchema.parse(base).plugins).toEqual([])
    const parsed = agentConfigSchema.parse({ ...base, plugins: [{ module: './x', options: { a: 1 } }] })
    expect(parsed.plugins).toEqual([{ module: './x', options: { a: 1 } }])
  })

  test('an entry without a module is refused', () => {
    expect(agentConfigSchema.safeParse({ ...base, plugins: [{ options: {} }] }).success).toBe(false)
    expect(agentConfigSchema.safeParse({ ...base, plugins: [{ module: '' }] }).success).toBe(false)
  })
})

describe('loadAgentPlugins', () => {
  test('loads a local folder plugin and hands it its options', async () => {
    const fake = writeFakeAgentPlugin('local')
    const [plugin] = await loadAgentPlugins([{ module: fake.module, options: { a: 1 } }], tempDir())
    expect(plugin?.name).toBe('local')
  })

  test('a relative module resolves against the base folder', async () => {
    const fake = writeFakeAgentPlugin('rel')
    const plugins = await loadAgentPlugins([{ module: './plugin' }], join(fake.dir, '..'))
    expect(plugins.map((p) => p.name)).toEqual(['rel'])
  })

  test('a module without createAgentPlugin fails with a named error', async () => {
    const module = writeModuleWithout()
    const failure = await loadAgentPlugins([{ module }], tempDir()).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(String(failure)).toContain(`agent plugin module ${module} does not export createAgentPlugin`)
  })

  test('a module that cannot be loaded fails with a named error and a cause', async () => {
    const failure = await loadAgentPlugins([{ module: '/tmp/sh-no-such-module/x.js' }], tempDir()).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(String(failure)).toContain('cannot load agent plugin module /tmp/sh-no-such-module/x.js')
    expect((failure as Error).cause).toBeDefined()
  })
})

describe('plugins from the config start with the agent', () => {
  test('starts, exchanges plugin frames with the hub and stops with the agent', async () => {
    const h = hub()
    const home = shortDir()
    const fake = writeFakeAgentPlugin('fake')
    const config = {
      hubUrl: h.url,
      machineId: 'laptop',
      token: 'secret',
      name: 'Laptop',
      plugins: [{ module: fake.module, options: { level: 3 } }],
    }
    writeFileSync(join(home, 'agent.json'), JSON.stringify(config), { mode: 0o600 })
    const agent = await startAgent({ SCHERFF_DIR: home, HOME: tempDir() })
    cleanups.push(() => agent.stop())
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'plugin', plugin: 'fake', kind: 'ping', payload: { n: 1 } })
    await waitFor(() => (h.connections[0]?.of('plugin').length ?? 0) >= 1)
    expect(h.connections[0]?.of('plugin').find((m) => m.kind === 'echo')).toEqual({
      type: 'plugin',
      plugin: 'fake',
      kind: 'echo',
      payload: { kind: 'ping', payload: { n: 1 } },
    })
    expect(existsSync(fake.stopFile)).toBe(false)
    await agent.stop()
    expect(existsSync(fake.stopFile)).toBe(true)
  })
})
