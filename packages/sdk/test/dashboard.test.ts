import { describe, expect, test } from 'bun:test'
import { MEMORY_DEFAULTS } from '@scherff/protocol'
import { connectionPanelSchema, dashboardStateSchema, type Action, type ConnectionPanel } from '../src/index'

const CAPS = {
  accounts: false,
  usage: false,
  context: true,
  handoff: false,
  rollover: false,
  compact: false,
  terminal: false,
  resume: true,
  pastSessions: true,
  subagents: false,
  login: true,
}

const machine = { id: 'laptop', name: 'Laptop', online: true, favorites: [], accounts: {} }
const state = (machines: unknown[]) => ({ mode: 'desk', mirror: 'summary', sessions: [], machines, quota: {} })

describe('dashboard machine providers', () => {
  test('a machine lists its providers with capabilities', () => {
    const parsed = dashboardStateSchema.parse(state([{ ...machine, providers: [{ id: 'gemini', label: 'Gemini', capabilities: CAPS }] }]))
    expect(parsed.machines[0]?.providers).toEqual([{ id: 'gemini', label: 'Gemini', capabilities: CAPS }])
  })

  test('installable and installing are optional so an older hub state still parses', () => {
    const base = { ...machine, providers: [] }
    expect(dashboardStateSchema.safeParse(state([base])).success).toBe(true)
    const full = dashboardStateSchema.parse(state([{ ...base, installable: [{ id: 'gemini', label: 'Gemini' }], installing: ['gemini'] }]))
    expect(full.machines[0]?.installable).toEqual([{ id: 'gemini', label: 'Gemini' }])
    expect(full.machines[0]?.installing).toEqual(['gemini'])
  })

  test('providers are required, capabilities are complete', () => {
    expect(dashboardStateSchema.safeParse(state([machine])).success).toBe(false)
    const partial = { ...CAPS, login: undefined }
    expect(dashboardStateSchema.safeParse(state([{ ...machine, providers: [{ id: 'g', label: 'G', capabilities: partial }] }])).success).toBe(false)
  })
})

describe('dashboard plugin buttons', () => {
  const action: Action = { type: 'plugin.action', plugin: 'sample', kind: 'open' }
  const button = (plugin: string, id: string) => ({ plugin, id, label: { text: id }, action: { ...action, plugin } })
  const base = { mode: 'desk', mirror: 'summary', sessions: [], machines: [], quota: {} }

  test('plugins defaults to an empty list', () => {
    expect(dashboardStateSchema.parse(base).plugins).toEqual([])
  })

  test('a button carries its plugin, id, label and action', () => {
    const parsed = dashboardStateSchema.parse({ ...base, plugins: [button('sample', 'a')] })
    expect(parsed.plugins).toEqual([button('sample', 'a')])
  })

  test('eight buttons per plugin are accepted, a ninth is rejected', () => {
    const eight = Array.from({ length: 8 }, (_, i) => button('sample', `b${String(i)}`))
    expect(dashboardStateSchema.safeParse({ ...base, plugins: eight }).success).toBe(true)
    expect(dashboardStateSchema.safeParse({ ...base, plugins: [...eight, button('sample', 'b8')] }).success).toBe(false)
  })

  test('the cap is per plugin, not overall', () => {
    const many = ['one', 'two'].flatMap((plugin) => Array.from({ length: 8 }, (_, i) => button(plugin, `b${String(i)}`)))
    expect(dashboardStateSchema.safeParse({ ...base, plugins: many }).success).toBe(true)
  })

  test('a button without an id, a plugin or an action is rejected', () => {
    for (const key of ['id', 'plugin', 'label', 'action']) {
      const broken = Object.fromEntries(Object.entries(button('sample', 'a')).filter(([name]) => name !== key))
      expect(dashboardStateSchema.safeParse({ ...base, plugins: [broken] }).success).toBe(false)
    }
  })
})

describe('dashboard alarms', () => {
  test('a state without alarms parses to alarms []', () => {
    expect(dashboardStateSchema.parse(state([])).alarms).toEqual([])
  })
})

describe('dashboard jobs', () => {
  const job = {
    id: 'j1',
    machineId: 'laptop',
    name: 'matrix',
    state: 'running' as const,
    done: 8,
    fail: 1,
    diff: 0,
    total: 23,
    current: 'linux',
    silent: false,
    startedAt: 1,
    activityAt: 2,
    updatedAt: 3,
  }

  test('a state without jobs parses to jobs []', () => {
    expect(dashboardStateSchema.parse(state([])).jobs).toEqual([])
  })

  test('a state with jobs keeps them and rejects an unknown job state', () => {
    expect(dashboardStateSchema.parse({ ...state([]), jobs: [job] }).jobs).toEqual([job])
    expect(dashboardStateSchema.safeParse({ ...state([]), jobs: [{ ...job, state: 'paused' }] }).success).toBe(false)
  })
})

describe('dashboard memory', () => {
  test('a dashboard without memory still parses and one with a memory panel and machine status keeps both', () => {
    expect(dashboardStateSchema.parse(state([])).memory).toBeUndefined()
    const panel = { saved: null, defaults: MEMORY_DEFAULTS, prompt: true, hubGit: true, hubCopy: false, hubRetired: false }
    const status = { state: 'synced', folder: '/h/.claude' } as const
    const parsed = dashboardStateSchema.parse({ ...state([{ ...machine, providers: [], memory: status }]), memory: panel })
    expect(parsed.memory).toEqual(panel)
    expect(parsed.machines[0]?.memory).toEqual({
      ...status,
      conflictPaths: [],
      secretPaths: [],
      missingShared: [],
      blockedPaths: [],
      blockers: [],
      skillBlockers: [],
    })
  })
})

describe('dashboard connections', () => {
  test('a dashboard without connections still parses and one with a panel keeps it and the machine flag', () => {
    expect(dashboardStateSchema.parse(state([])).connections).toBeUndefined()
    const panel: ConnectionPanel[] = [{ id: '0a1b2c3d', kind: 'anthropic', label: 'Team key', off: ['desktop'] }]
    const parsed = dashboardStateSchema.parse({ ...state([{ ...machine, providers: [], hubConnections: true }]), connections: panel })
    expect(parsed.connections).toEqual(panel)
    expect(parsed.machines[0]?.hubConnections).toBe(true)
  })
  test('the panel accepts an unknown kind and a context, and a machine lists its connection kinds', () => {
    const parsed = connectionPanelSchema.parse({ id: '0a1b2c3d', kind: 'future', label: 'X', off: [], context: 64_000 })
    expect(parsed.kind).toBe('future')
    expect(parsed.context).toBe(64_000)
    const machineState = dashboardStateSchema.parse(state([{ ...machine, providers: [], connectionKinds: ['anthropic', 'openai'] }]))
    expect(machineState.machines[0]?.connectionKinds).toEqual(['anthropic', 'openai'])
  })
  test('the panel drops an extra key field from its output', () => {
    const parsed = connectionPanelSchema.parse({ id: '0a1b2c3d', kind: 'anthropic', label: 'Team key', off: [], key: 'sk-ant-test-0000000000000000' })
    expect(parsed).toEqual({ id: '0a1b2c3d', kind: 'anthropic', label: 'Team key', off: [] })
    expect('key' in parsed).toBe(false)
  })
})
