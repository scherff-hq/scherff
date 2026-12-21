import { describe, expect, test } from 'bun:test'
import {
  COMMAND_NAMES,
  COMMAND_TIMEOUTS_MS,
  HUB_CONNECTIONS_MAX,
  MODEL_BODY_MAX_BYTES,
  MODEL_STREAMS_PER_MACHINE,
  NON_RETRYABLE,
  accountApiSchema,
  commandArgsSchemas,
  commandResultSchemas,
  connectionKeySchema,
  helloSchema,
  hubConnectionSchema,
  modelIdSchema,
  toolkitSettingsSchema,
} from '../src/index'

const hubConnection = { id: '0a1b2c3d', kind: 'anthropic', label: 'Team key' } as const
const settingsBase = { list: [], proxyBase: 'https://hub.example/agent/mcp' }

describe('connection schemas', () => {
  test('a pasted key is trimmed and inner whitespace is refused', () => {
    expect(connectionKeySchema.parse(' sk-ant-test-0000000000000000\n')).toBe('sk-ant-test-0000000000000000')
    expect(connectionKeySchema.safeParse('sk-ant test-000000').success).toBe(false)
  })
  test('a model id cannot look like a flag', () => {
    expect(modelIdSchema.safeParse('--dangerously-skip-permissions').success).toBe(false)
    expect(modelIdSchema.parse('claude-x-1[1m]')).toBe('claude-x-1[1m]')
  })
  test('launch accepts a model and connectionAdd no longer exists', () => {
    expect(commandArgsSchemas.launch.parse({ cwd: '/a', provider: 'claude', model: 'm1' }).model).toBe('m1')
    expect(COMMAND_NAMES as readonly string[]).not.toContain('connectionAdd')
    expect(NON_RETRYABLE.has('connectionAdd' as never)).toBe(false)
    expect('connectionAdd' in COMMAND_TIMEOUTS_MS).toBe(false)
    expect('connectionAdd' in commandResultSchemas).toBe(false)
  })
})

describe('hub connections', () => {
  test('a hub connection has an eight digit hex id, a known kind and a label', () => {
    expect(hubConnectionSchema.parse(hubConnection)).toEqual(hubConnection)
    expect(hubConnectionSchema.safeParse({ ...hubConnection, id: '0A1B2C3D' }).success).toBe(false)
    expect(hubConnectionSchema.safeParse({ ...hubConnection, id: '0a1b2c3' }).success).toBe(false)
    expect(hubConnectionSchema.safeParse({ ...hubConnection, kind: 'other' }).success).toBe(false)
    expect(hubConnectionSchema.safeParse({ ...hubConnection, label: ' ' }).success).toBe(false)
  })
  test('the limits', () => {
    expect(HUB_CONNECTIONS_MAX).toBe(32)
    expect(MODEL_BODY_MAX_BYTES).toBe(32 * 1024 * 1024)
    expect(MODEL_STREAMS_PER_MACHINE).toBe(64)
  })
  test('settings without connections still parse and one with them keeps them and the model base', () => {
    expect(toolkitSettingsSchema.parse(settingsBase).connections).toBeUndefined()
    const parsed = toolkitSettingsSchema.parse({ ...settingsBase, connections: [hubConnection] })
    expect(parsed.connections).toEqual([hubConnection])
  })
  test('settings with two equal connection ids fail', () => {
    expect(toolkitSettingsSchema.safeParse({ ...settingsBase, connections: [hubConnection, { ...hubConnection, label: 'Other' }] }).success).toBe(false)
  })
  test('settings hold at most the connection limit', () => {
    const many = Array.from({ length: HUB_CONNECTIONS_MAX + 1 }, (_, i) => ({ ...hubConnection, id: i.toString(16).padStart(8, '0') }))
    expect(toolkitSettingsSchema.safeParse({ ...settingsBase, connections: many }).success).toBe(false)
    expect(toolkitSettingsSchema.safeParse({ ...settingsBase, connections: many.slice(1) }).success).toBe(true)
  })
  test('hello announces hub connections and an account api can be hub held', () => {
    const hello = { type: 'hello', protocol: 4, machineId: 'm', name: 'M', version: '1', sessions: [], providers: [], accounts: [], favorites: [] }
    expect(helloSchema.parse({ ...hello, hubConnections: true }).hubConnections).toBe(true)
    expect(helloSchema.safeParse({ ...hello, hubConnections: false }).success).toBe(false)
    expect(accountApiSchema.parse({ kind: 'anthropic', models: [], hub: true }).hub).toBe(true)
  })
})
