import { describe, expect, test } from 'bun:test'
import { MACHINE_NAME_MAX, MEMORY_DEFAULTS, PLUGIN_ACTION_PAYLOAD_MAX_BYTES } from '@scherff/protocol'
import { actionButtonSchema, actionSchema, type Action } from '../src/index'
import { ID, ID2 } from './support'

const actions: Action[] = [
  { type: 'permission.verdict', permissionId: ID, verdict: 'allow' },
  { type: 'permission.choose', permissionId: ID, optionId: 'proceed_once' },
  { type: 'provider.login', machineId: 'laptop', provider: 'gemini' },
  { type: 'provider.loginCode', machineId: 'laptop', provider: 'gemini', code: '4/0AbC' },
  { type: 'question.pick', askId: ID, index: 0, option: 1 },
  { type: 'question.toggle', askId: ID, index: 0, option: 1 },
  { type: 'question.submit', askId: ID, index: 0 },
  { type: 'held.delete', conversationId: ID, entryId: ID2 },
  { type: 'held.sendNow', conversationId: ID },
  { type: 'session.resume', conversationId: ID },
  { type: 'session.keepOpen', conversationId: ID },
  { type: 'session.compact', conversationId: ID },
  { type: 'session.subagents', conversationId: ID },
  { type: 'session.close', conversationId: ID, confirm: true },
  { type: 'session.terminal', conversationId: ID, run: 'ls' },
  { type: 'session.terminal', conversationId: ID, keys: ['Enter'], screen: true },
  { type: 'session.terminal', conversationId: ID, screen: true, replaceMessageId: ID },
  { type: 'session.handoff', conversationId: ID, target: 'laptop', mode: 'wip', accountId: 'a' },
  { type: 'session.switchAccount', conversationId: ID, accountId: 'a', force: true },
  { type: 'session.start', machineId: 'laptop', cwd: '/w', provider: 'claude', accountId: 'a', name: 'n' },
  { type: 'session.start', machineId: 'laptop', cwd: '/w', ref: 'r1' },
  { type: 'session.resumePast', machineId: 'laptop', cwd: '/w', sessionId: 's1', provider: 'gemini', accountId: 'a' },
  { type: 'account.loginStart', machineId: 'laptop', provider: 'claude' },
  { type: 'account.loginCode', machineId: 'laptop', provider: 'claude', code: 'abc' },
  { type: 'account.loginCancel', machineId: 'laptop', provider: 'claude', key: 'k' },
  { type: 'account.remove', machineId: 'laptop', provider: 'claude', accountId: 'a', confirm: false },
  { type: 'trust.answer', requestId: ID, trust: true },
  { type: 'sync.choose', token: 'tok', choice: 'remote' },
  { type: 'settings.mode', mode: 'away' },
  { type: 'settings.mirror', level: 'summary' },
  { type: 'settings.sync', on: false },
  { type: 'repo.add', machineId: 'laptop', label: 'repo', repo: 'git@x:y.git' },
  { type: 'provider.install', machineId: 'laptop', provider: 'gemini' },
]

const memoryActions: Action[] = [
  { type: 'memory.save', settings: MEMORY_DEFAULTS },
  { type: 'memory.later' },
  { type: 'memory.moveLink', machineId: 'laptop', provider: 'claude', accountId: 'a', entry: 'skills' },
  { type: 'memory.moveLink', machineId: 'laptop', provider: 'agents', accountId: 'default', entry: 'alpha' },
  { type: 'memory.widen', machineId: 'laptop' },
  { type: 'memory.removeHubCopy', confirm: true },
]

const connectionActions: Action[] = [
  { type: 'connection.save', kind: 'anthropic', label: 'Team key', key: 'sk-ant-test-0000000000000000' },
  { type: 'connection.setMachine', id: '0a1b2c3d', machineId: 'laptop', on: false },
  { type: 'connection.setCheck', id: '0a1b2c3d', check: 'auto', on: true },
  { type: 'connection.remove', id: '0a1b2c3d', confirm: false },
]

describe('connection actions', () => {
  for (const action of connectionActions) {
    test(`${action.type} round-trips`, () => {
      expect(actionSchema.parse(JSON.parse(JSON.stringify(action)))).toEqual(action)
    })
  }
  test('connection.save trims the key and refuses one with a space inside', () => {
    const save = { type: 'connection.save', kind: 'anthropic', label: 'Team key' } as const
    expect(actionSchema.parse({ ...save, key: ' sk-ant-test-0000000000000000\n' })).toEqual({ ...save, key: 'sk-ant-test-0000000000000000' })
    expect(actionSchema.safeParse({ ...save, key: 'sk-ant test-000000' }).success).toBe(false)
  })
  test('connection.save takes a gemini or openai connection with optional key, address and context', () => {
    const open = { type: 'connection.save', kind: 'openai', label: 'Local', baseUrl: 'http://192.168.1.5:8090/v1/', context: 32_000 } as const
    expect(actionSchema.parse(open)).toEqual(open)
    expect(actionSchema.parse({ type: 'connection.save', kind: 'gemini', label: 'G', key: 'AIza-test-000000000' }).type).toBe('connection.save')
    expect(actionSchema.safeParse({ ...open, kind: 'other' }).success).toBe(false)
    expect(actionSchema.safeParse({ ...open, baseUrl: 'x'.repeat(501) }).success).toBe(false)
    expect(actionSchema.safeParse({ ...open, baseUrl: 'http://example.com/v1', context: 10 }).success).toBe(true)
  })
  test('connection.add is gone and the id must be eight hex digits', () => {
    expect(
      actionSchema.safeParse({ type: 'connection.add', machineId: 'laptop', kind: 'anthropic', label: 'a', key: 'sk-ant-test-0000000000000000' }).success,
    ).toBe(false)
    expect(actionSchema.safeParse({ type: 'connection.remove', id: 'nope', confirm: true }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'connection.setMachine', id: '0a1b2c3d', machineId: 'laptop' }).success).toBe(false)
  })
})

describe('actions', () => {
  for (const action of actions) {
    test(`${action.type} round-trips`, () => {
      expect(actionSchema.parse(JSON.parse(JSON.stringify(action)))).toEqual(action)
    })
  }

  test('memory actions parse', () => {
    for (const action of memoryActions) expect(actionSchema.parse(JSON.parse(JSON.stringify(action)))).toEqual(action)
    expect(actionSchema.safeParse({ type: 'memory.moveLink', machineId: 'laptop', provider: 'other', accountId: 'a', entry: 'skills' }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'memory.save', settings: { ...MEMORY_DEFAULTS, source: { kind: 'git', url: 'a b' } } }).success).toBe(false)
  })

  test('an unknown type is rejected', () => {
    expect(actionSchema.safeParse({ type: 'session.explode', conversationId: ID }).success).toBe(false)
  })

  test('a non-ULID id is rejected', () => {
    expect(actionSchema.safeParse({ type: 'session.resume', conversationId: 'abc' }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'permission.verdict', permissionId: '01HZX3J6V9Q2W8E4R5T7Y0ABCI', verdict: 'deny' }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'held.delete', conversationId: ID, entryId: 'x' }).success).toBe(false)
  })

  test('a verdict other than allow or deny is rejected', () => {
    expect(actionSchema.safeParse({ type: 'permission.verdict', permissionId: ID, verdict: 'maybe' }).success).toBe(false)
  })

  test('every handoff mode round-trips and any other mode is rejected', () => {
    for (const mode of ['confirm', 'wip', 'wipUntracked', 'plain', 'offline']) {
      expect(actionSchema.safeParse({ type: 'session.handoff', conversationId: ID, target: 'laptop', mode }).success).toBe(true)
    }
    expect(actionSchema.safeParse({ type: 'session.handoff', conversationId: ID, target: 'laptop', mode: 'x' }).success).toBe(false)
  })

  test('a terminal action with no input is rejected', () => {
    expect(actionSchema.safeParse({ type: 'session.terminal', conversationId: ID }).success).toBe(false)
  })

  test('a machine name is trimmed, bounded and free of control characters', () => {
    const parse = (name: string) => actionSchema.safeParse({ type: 'machine.add', name })
    expect(parse('  My Laptop  ')).toMatchObject({ success: true, data: { name: 'My Laptop' } })
    expect(parse('a'.repeat(MACHINE_NAME_MAX)).success).toBe(true)
    expect(parse('a'.repeat(MACHINE_NAME_MAX + 1)).success).toBe(false)
    for (const bad of ['', '   ', 'a\nb', 'a\u0000b', 'a\u007fb']) expect(parse(bad).success).toBe(false)
  })

  test('a machine id with a slash is rejected', () => {
    expect(actionSchema.safeParse({ type: 'session.start', machineId: 'a/b', cwd: '/w' }).success).toBe(false)
  })
})

describe('provider actions', () => {
  test('permission.choose needs a non-empty option id', () => {
    expect(actionSchema.safeParse({ type: 'permission.choose', permissionId: ID, optionId: '' }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'permission.choose', permissionId: 'x', optionId: 'o' }).success).toBe(false)
  })

  test('provider.loginCode caps the code at 512 characters', () => {
    const login = (code: string) => ({ type: 'provider.loginCode', machineId: 'laptop', provider: 'gemini', code })
    expect(actionSchema.safeParse(login('c'.repeat(512))).success).toBe(true)
    expect(actionSchema.safeParse(login('c'.repeat(513))).success).toBe(false)
    expect(actionSchema.safeParse(login('')).success).toBe(false)
  })

  test('provider.login needs a provider and a valid machine id', () => {
    expect(actionSchema.safeParse({ type: 'provider.login', machineId: 'laptop' }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'provider.login', machineId: 'a/b', provider: 'gemini' }).success).toBe(false)
  })
})

describe('provider.login accounts', () => {
  const login = (over: object) => ({ type: 'provider.login', machineId: 'laptop', provider: 'gemini', ...over })

  test('takes an account id or add, never both', () => {
    expect(actionSchema.safeParse(login({ add: true })).success).toBe(true)
    expect(actionSchema.safeParse(login({ accountId: 'a1b2c3d4' })).success).toBe(true)
    expect(actionSchema.safeParse(login({ accountId: '' })).success).toBe(false)
    expect(actionSchema.safeParse(login({ add: false })).success).toBe(false)
    expect(actionSchema.safeParse(login({ add: true, accountId: 'a1b2c3d4' })).success).toBe(false)
  })
})

describe('action buttons', () => {
  const action: Action = { type: 'session.resume', conversationId: ID }

  test('a label is a notice code or plain text', () => {
    expect(actionButtonSchema.safeParse({ id: ID, action, label: { code: 'queued' } }).success).toBe(true)
    expect(actionButtonSchema.safeParse({ id: ID, action, label: { code: 'switching', params: { account: 'a' } } }).success).toBe(true)
    expect(actionButtonSchema.safeParse({ id: ID, action, label: { text: 'Resume' } }).success).toBe(true)
  })

  test('any other label shape is rejected', () => {
    expect(actionButtonSchema.safeParse({ id: ID, action, label: 'Resume' }).success).toBe(false)
    expect(actionButtonSchema.safeParse({ id: ID, action, label: { code: 'nope' } }).success).toBe(false)
    expect(actionButtonSchema.safeParse({ id: ID, action, label: { code: 'queued', text: 'x' } }).success).toBe(false)
    expect(actionButtonSchema.safeParse({ id: ID, action, label: {} }).success).toBe(false)
  })

  test('the button id must be a ULID', () => {
    expect(actionButtonSchema.safeParse({ id: 'x', action, label: { text: 'a' } }).success).toBe(false)
  })
})

describe('plugin.action', () => {
  const pluginAction = (over: Record<string, unknown> = {}) => ({ type: 'plugin.action' as const, plugin: 'sample', kind: 'close', ...over })

  test('round trips with and without a payload', () => {
    expect(actionSchema.parse(pluginAction())).toEqual(pluginAction())
    const withPayload = pluginAction({ payload: { id: 'a', n: [1, 2] } })
    expect(actionSchema.parse(withPayload)).toEqual(withPayload)
  })

  test('a payload over the limit is rejected, one at the limit is not', () => {
    const text = (length: number) => 'x'.repeat(length - 2)
    expect(actionSchema.safeParse(pluginAction({ payload: text(PLUGIN_ACTION_PAYLOAD_MAX_BYTES) })).success).toBe(true)
    expect(actionSchema.safeParse(pluginAction({ payload: text(PLUGIN_ACTION_PAYLOAD_MAX_BYTES + 1) })).success).toBe(false)
  })

  test('a bad plugin name or an empty or long kind is rejected', () => {
    for (const plugin of ['', 'A', '1a', 'a_b', 'a'.repeat(41)]) expect(actionSchema.safeParse(pluginAction({ plugin })).success).toBe(false)
    expect(actionSchema.safeParse(pluginAction({ kind: '' })).success).toBe(false)
    expect(actionSchema.safeParse(pluginAction({ kind: 'k'.repeat(64) })).success).toBe(true)
    expect(actionSchema.safeParse(pluginAction({ kind: 'k'.repeat(65) })).success).toBe(false)
  })

  test('works inside a button', () => {
    expect(actionButtonSchema.safeParse({ id: ID, action: pluginAction(), label: { text: 'Close' } }).success).toBe(true)
  })
})

describe('alarm actions', () => {
  test('alarm.settings with a patch parses', () => {
    expect(actionSchema.safeParse({ type: 'alarm.settings', patch: { maxActive: 10, runsDays: null } }).success).toBe(true)
    expect(actionSchema.safeParse({ type: 'alarm.settings', patch: { bogus: 1 } }).success).toBe(false)
    expect(actionSchema.safeParse({ type: 'alarm.delete', alarmId: ID }).success).toBe(true)
  })

  test('session.start accepts remember false and rejects remember true', () => {
    expect(actionSchema.safeParse({ type: 'session.start', machineId: 'laptop', cwd: '/w', remember: false }).success).toBe(true)
    expect(actionSchema.safeParse({ type: 'session.start', machineId: 'laptop', cwd: '/w', remember: true }).success).toBe(false)
  })
})
