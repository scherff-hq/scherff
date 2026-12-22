import { describe, expect, test } from 'bun:test'
import {
  COMMAND_NAMES,
  COMMAND_TIMEOUTS_MS,
  HUB_CONNECTIONS_MAX,
  MODEL_BODY_MAX_BYTES,
  MODEL_STREAMS_PER_MACHINE,
  NON_RETRYABLE,
  CONNECTION_KINDS,
  accountApiSchema,
  connectionBaseUrlSchema,
  connectionContextSchema,
  connectionModelSchema,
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

describe('connection kinds and addresses', () => {
  test('the kinds', () => {
    expect([...CONNECTION_KINDS]).toEqual(['anthropic', 'gemini', 'openai'])
    expect(hubConnectionSchema.parse({ ...hubConnection, kind: 'gemini', context: 200_000 }).context).toBe(200_000)
  })
  const accepted: [string, string][] = [
    ['https://api.example.com/v1/', 'https://api.example.com/v1'],
    ['http://100.64.0.1:8090/v1', 'http://100.64.0.1:8090/v1'],
    ['http://100.127.255.255/v1', 'http://100.127.255.255/v1'],
    ['http://192.168.1.5/v1', 'http://192.168.1.5/v1'],
    ['http://10.1.2.3/v1', 'http://10.1.2.3/v1'],
    ['http://172.16.0.1/v1', 'http://172.16.0.1/v1'],
    ['http://172.31.255.1/v1', 'http://172.31.255.1/v1'],
    ['http://127.0.0.1:1234/v1', 'http://127.0.0.1:1234/v1'],
    ['http://localhost:11434/v1', 'http://localhost:11434/v1'],
    ['http://[::1]:8080/v1', 'http://[::1]:8080/v1'],
    ['http://[fd12:3456::1]/v1', 'http://[fd12:3456::1]/v1'],
    ['http://[fc00::1]/v1', 'http://[fc00::1]/v1'],
    ['https://8.8.8.8/v1', 'https://8.8.8.8/v1'],
    ['http://0x7f.1/v1', 'http://127.0.0.1/v1'],
  ]
  for (const [input, output] of accepted) {
    test(`accepts ${input}`, () => {
      expect(connectionBaseUrlSchema.parse(input)).toBe(output)
    })
  }
  const refused = [
    'http://example.com/v1',
    'http://8.8.8.8/v1',
    'http://100.128.0.1/v1',
    'http://100.63.255.255/v1',
    'http://172.15.0.1/v1',
    'http://172.32.0.1/v1',
    'http://mac-mini:8090/v1',
    'http://localhost.example.com/v1',
    'https://u:p@x.com/v1',
    'https://u@x.com/v1',
    'https://x.com/v1?a=1',
    'https://x.com/v1?',
    'https://x.com/v1#a',
    'https://x.com/v1#',
    'http://169.254.169.254/v1',
    'https://169.254.169.254/v1',
    'https://[::ffff:169.254.169.254]/v1',
    'http://[::ffff:8.8.8.8]/v1',
    'http://2130706433.example.com/v1',
    'http://134744072/v1',
    'http://0x08080808/v1',
    'http://010.8.8.8/v1',
    'http://[fe80::1]/v1',
    'http://[2001:db8::1]/v1',
    'ftp://x.com',
    'not a url',
    '',
    `https://x.com/${'a'.repeat(500)}`,
  ]
  for (const input of refused) {
    test(`refuses ${input.slice(0, 40)}`, () => {
      expect(connectionBaseUrlSchema.safeParse(input).success).toBe(false)
    })
  }
  test('decimal and hex forms of a private address are judged by the normalised host', () => {
    expect(connectionBaseUrlSchema.parse('http://3232235777/v1')).toBe('http://192.168.1.1/v1')
    expect(connectionBaseUrlSchema.parse('http://[::ffff:192.168.1.1]/v1')).toBe('http://[::ffff:c0a8:101]/v1')
  })
  test('context is a whole number from 1000 to 10000000', () => {
    expect(connectionContextSchema.parse(1000)).toBe(1000)
    expect(connectionContextSchema.parse(10_000_000)).toBe(10_000_000)
    for (const bad of [999, 10_000_001, 1000.5, '5000']) expect(connectionContextSchema.safeParse(bad).success).toBe(false)
  })
  test('a model may carry context and output', () => {
    expect(connectionModelSchema.parse({ id: 'm1', label: 'M', context: 128_000, output: 8192 })).toEqual({
      id: 'm1',
      label: 'M',
      context: 128_000,
      output: 8192,
    })
    expect(connectionModelSchema.parse({ id: 'm1', label: 'M' })).toEqual({ id: 'm1', label: 'M' })
    expect(connectionModelSchema.safeParse({ id: 'm1', label: 'M', output: 0 }).success).toBe(false)
  })
  test('hello carries optional connection kinds, at most 20 of at most 40 characters', () => {
    const hello = { type: 'hello', protocol: 4, machineId: 'm', name: 'M', version: '1', sessions: [], providers: [], accounts: [], favorites: [] }
    expect(helloSchema.parse(hello).connectionKinds).toBeUndefined()
    expect(helloSchema.parse({ ...hello, connectionKinds: ['anthropic', 'future'] }).connectionKinds).toEqual(['anthropic', 'future'])
    expect(helloSchema.safeParse({ ...hello, connectionKinds: Array(21).fill('a') }).success).toBe(false)
    expect(helloSchema.safeParse({ ...hello, connectionKinds: ['a'.repeat(41)] }).success).toBe(false)
  })
})
