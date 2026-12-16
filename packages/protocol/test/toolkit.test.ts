import { describe, expect, test } from 'bun:test'
import {
  COMMAND_TIMEOUTS_MS,
  NON_RETRYABLE,
  PROTOCOL_VERSION,
  commandResultSchemas,
  decodeAgentToHub,
  decodeHubToAgent,
  toolkitEntrySchema,
  toolkitSettingsSchema,
} from '../src/index'

const remote = { id: 'dpb', name: 'dpb', kind: 'remote', upstreamUrl: 'https://dpb.example/mcp', auth: 'header', headerNames: ['Authorization'] } as const
const stdio = { id: 'shell', name: 'shell', kind: 'stdio', command: 'npx', args: ['-y', 'x'], envNames: ['KEY'], machines: 'all' } as const

const helloBase = {
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  machineId: 'mac',
  name: 'Mac',
  version: '1',
  sessions: [],
  providers: [],
  accounts: [],
  favorites: [],
}

const same = (actual: unknown, expected: unknown): void => {
  expect(actual).toEqual(expected)
}

describe('toolkit protocol', () => {
  test('the protocol version did not change', () => {
    expect(PROTOCOL_VERSION).toBe(4)
  })

  test('a hello without the flag still parses and the flag only accepts true', () => {
    expect(decodeAgentToHub(JSON.stringify(helloBase))).toMatchObject({ type: 'hello' })
    expect(decodeAgentToHub(JSON.stringify({ ...helloBase, toolkit: true }))).toMatchObject({ toolkit: true })
    expect(decodeAgentToHub(JSON.stringify({ ...helloBase, toolkit: false }))).toBeNull()
  })

  test('remote and stdio entries parse and defaults fill the optional lists', () => {
    same(toolkitEntrySchema.parse(remote), remote)
    same(toolkitEntrySchema.parse(stdio), stdio)
    expect(toolkitEntrySchema.parse({ ...remote, auth: 'none', headerNames: undefined })).toEqual({ ...remote, auth: 'none', headerNames: [] })
    expect(toolkitEntrySchema.parse({ id: 'a', name: 'a', kind: 'stdio', command: 'x' })).toEqual({
      id: 'a',
      name: 'a',
      kind: 'stdio',
      command: 'x',
      args: [],
      envNames: [],
      machines: 'all',
    })
  })

  test('ids, names, header names and urls are checked', () => {
    for (const bad of [
      { id: 'A' },
      { id: 'a/b' },
      { name: 'has space' },
      { name: '' },
      { upstreamUrl: 'ftp://x/y' },
      { upstreamUrl: 'not a url' },
      { headerNames: ['bad name'] },
      { auth: 'basic' },
    ]) {
      expect(toolkitEntrySchema.safeParse({ ...remote, ...bad }).success).toBe(false)
    }
    expect(toolkitEntrySchema.safeParse({ ...stdio, envNames: ['1BAD'] }).success).toBe(false)
  })

  test('settings carry no secret fields except the credential and the stdio environment, and ids and names are unique', () => {
    expect(toolkitSettingsSchema.safeParse({ list: [remote, stdio], proxyBase: 'https://h/agent/mcp', credential: 'tok' }).success).toBe(true)
    expect(toolkitSettingsSchema.safeParse({ list: [remote, { ...remote, name: 'other' }], proxyBase: '' }).success).toBe(false)
    expect(toolkitSettingsSchema.safeParse({ list: [remote, { ...remote, id: 'two' }], proxyBase: '' }).success).toBe(false)
  })

  test('the hub sends settings and the agent answers with a status, and a status without found entries still parses', () => {
    const settings = { list: [remote], proxyBase: 'https://h/agent/mcp' }
    expect(decodeHubToAgent(JSON.stringify({ type: 'toolkitSettings', settings }))).toMatchObject({ type: 'toolkitSettings' })
    const status = { credential: true, entries: [{ id: 'dpb', provider: 'claude', accountId: 'default', state: 'written' }] } as const
    same(decodeAgentToHub(JSON.stringify({ type: 'toolkitStatus', status })), { type: 'toolkitStatus', status: { ...status, found: [] } })
    expect(decodeAgentToHub(JSON.stringify({ type: 'toolkitStatus', status: { ...status, entries: [{ ...status.entries[0], state: 'odd' }] } }))).toBeNull()
  })

  test('commands are not retried and the import result holds the values the hub keeps', () => {
    for (const name of ['toolkitImport', 'toolkitReplace', 'toolkitForget'] as const) expect(NON_RETRYABLE.has(name)).toBe(true)
    expect(COMMAND_TIMEOUTS_MS.toolkitImport).toBe(30_000)
    expect(commandResultSchemas.toolkitImport.parse({ kind: 'remote', upstreamUrl: 'https://x/mcp', headers: { Authorization: 'Bearer t' } })).toMatchObject({
      kind: 'remote',
    })
    expect(commandResultSchemas.toolkitImport.safeParse({ kind: 'remote', upstreamUrl: 'https://x/mcp' }).success).toBe(false)
  })

  test('imported values and stdio env maps are bounded', () => {
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, n) => [`K${String(n)}`, 'v']))
    expect(commandResultSchemas.toolkitImport.safeParse({ kind: 'remote', upstreamUrl: 'https://x/mcp', headers: many }).success).toBe(false)
    expect(commandResultSchemas.toolkitImport.safeParse({ kind: 'stdio', command: 'x', args: [], env: many }).success).toBe(false)
    const ok = Object.fromEntries(Array.from({ length: 32 }, (_, n) => [`K${String(n)}`, 'v']))
    expect(commandResultSchemas.toolkitImport.safeParse({ kind: 'stdio', command: 'x', args: [], env: ok }).success).toBe(true)
    expect(toolkitSettingsSchema.safeParse({ list: [], proxyBase: '', stdioEnv: { a: many } }).success).toBe(false)
    expect(toolkitSettingsSchema.safeParse({ list: [], proxyBase: '', stdioEnv: { a: ok } }).success).toBe(true)
  })
})
