import { describe, expect, test } from 'bun:test'
import {
  PLUGIN_ACTION_PAYLOAD_MAX_BYTES,
  PLUGIN_PAYLOAD_MAX_BYTES,
  decodeAgentToHub,
  decodeHubToAgent,
  jsonWithinBytes,
  pluginMessageSchema,
  type AgentPlugin,
  type AgentPluginContext,
  type PluginClock,
  type ProviderCommand,
} from '../src/index'

const plugin = (name: string, payload: unknown) => JSON.stringify({ type: 'plugin', plugin: name, kind: 'k', payload })

describe('plugin envelope', () => {
  test('is accepted in both directions', () => {
    expect(decodeAgentToHub(plugin('a', { x: 1 }))).toEqual({ type: 'plugin', plugin: 'a', kind: 'k', payload: { x: 1 } })
    expect(decodeHubToAgent(plugin('a-b2', null))).toEqual({ type: 'plugin', plugin: 'a-b2', kind: 'k', payload: null })
  })

  test('rejects bad plugin names', () => {
    for (const name of ['', 'A', '1a', 'a_b', 'a b', 'a'.repeat(41)]) {
      expect(decodeAgentToHub(plugin(name, 1))).toBeNull()
      expect(decodeHubToAgent(plugin(name, 1))).toBeNull()
    }
    expect(decodeAgentToHub(plugin('a'.repeat(40), 1))).not.toBeNull()
  })

  test('rejects an empty kind', () => {
    expect(pluginMessageSchema.safeParse({ type: 'plugin', plugin: 'a', kind: '', payload: 1 }).success).toBe(false)
  })

  test('caps the payload at 64 KiB of JSON', () => {
    const text = (length: number) => 'x'.repeat(length - 2)
    expect(PLUGIN_PAYLOAD_MAX_BYTES).toBe(65_536)
    expect(decodeAgentToHub(plugin('a', text(PLUGIN_PAYLOAD_MAX_BYTES)))).not.toBeNull()
    expect(decodeAgentToHub(plugin('a', text(PLUGIN_PAYLOAD_MAX_BYTES + 1)))).toBeNull()
    expect(decodeHubToAgent(plugin('a', text(PLUGIN_PAYLOAD_MAX_BYTES + 1)))).toBeNull()
  })

  test('counts bytes, not characters', () => {
    const wide = 'ğ'.repeat(PLUGIN_PAYLOAD_MAX_BYTES / 2)
    expect(decodeAgentToHub(plugin('a', wide))).toBeNull()
  })
})

describe('plugin action payload limit', () => {
  test('is 4 KiB and smaller than the envelope limit', () => {
    expect(PLUGIN_ACTION_PAYLOAD_MAX_BYTES).toBe(4096)
    expect(PLUGIN_ACTION_PAYLOAD_MAX_BYTES).toBeLessThan(PLUGIN_PAYLOAD_MAX_BYTES)
  })

  test('jsonWithinBytes counts the JSON bytes and refuses what cannot be encoded', () => {
    const text = (length: number) => 'x'.repeat(length - 2)
    expect(jsonWithinBytes(text(PLUGIN_ACTION_PAYLOAD_MAX_BYTES), PLUGIN_ACTION_PAYLOAD_MAX_BYTES)).toBe(true)
    expect(jsonWithinBytes(text(PLUGIN_ACTION_PAYLOAD_MAX_BYTES + 1), PLUGIN_ACTION_PAYLOAD_MAX_BYTES)).toBe(false)
    expect(jsonWithinBytes(undefined, 1)).toBe(true)
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(jsonWithinBytes(loop, 100)).toBe(false)
  })
})

describe('agent plugin contract types', () => {
  test('a plugin written against the protocol types runs', () => {
    const clock: PluginClock = { now: () => 1, setTimeout: () => 0, clearTimeout: () => undefined }
    const command: ProviderCommand = { cmd: ['bin', '-p'], env: { A: '1' } }
    const sent: string[] = []
    const ctx: AgentPluginContext = {
      send: (kind) => sent.push(kind) > 0,
      accounts: () => [{ id: 'a', isDefault: true }],
      home: '/tmp/x',
      clock,
      onError: () => undefined,
      providerCommand: (provider) => (provider === 'p' ? command : undefined),
    }
    const plugin: AgentPlugin = {
      name: 'sample',
      start(c) {
        c.send('hello', {})
      },
      receive: () => undefined,
      stop: () => undefined,
    }
    plugin.start(ctx)
    expect(sent).toEqual(['hello'])
    expect(ctx.providerCommand('p')).toEqual(command)
    expect(ctx.providerCommand('q', 'acc')).toBeUndefined()
  })
})
