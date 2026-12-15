import { describe, expect, test } from 'bun:test'
import { COMMAND_TIMEOUTS_MS, MEMORY_DEFAULTS, NON_RETRYABLE, decodeAgentToHub, decodeHubToAgent, memorySettingsSchema, memorySourceSchema } from '../src/index'

describe('shared memory protocol', () => {
  test('defaults are the owner values: handoff on at 200000 and 300000 tokens, 90 s hello, kept in Scherff', () => {
    expect(MEMORY_DEFAULTS).toEqual({
      rollover: { on: true, thresholdTokens: 200_000, subagentThresholdTokens: 300_000, helloTimeoutMs: 90_000 },
      source: { kind: 'hub' },
      rules: true,
    })
    expect(memorySettingsSchema.parse(MEMORY_DEFAULTS)).toEqual(MEMORY_DEFAULTS)
  })

  test('a git source needs a url without spaces', () => {
    expect(memorySourceSchema.safeParse({ kind: 'git', url: 'git@github.com:me/memory.git' }).success).toBe(true)
    expect(memorySourceSchema.safeParse({ kind: 'git', url: '' }).success).toBe(false)
    expect(memorySourceSchema.safeParse({ kind: 'git', url: 'a b' }).success).toBe(false)
    expect(memorySourceSchema.safeParse({ kind: 'git', url: '--upload-pack=touch x' }).success).toBe(false)
    expect(memorySourceSchema.safeParse({ kind: 'git', url: '-oProxyCommand=x' }).success).toBe(false)
  })

  test('the hub sends unset settings as null and the agent reports a status', () => {
    expect(decodeHubToAgent(JSON.stringify({ type: 'memorySettings', settings: null }))).toEqual({ type: 'memorySettings', settings: null })
    const status = { state: 'blocked', folder: '/h/.claude', reason: 'other_remote', remote: 'git@x:y.git' } as const
    expect(decodeAgentToHub(JSON.stringify({ type: 'memoryStatus', status }))).toEqual({
      type: 'memoryStatus',
      status: { ...status, conflictPaths: [], secretPaths: [], missingShared: [], blockedPaths: [], blockers: [] },
    })
  })

  test('an unreachable status carries a short reason and older statuses without it still parse', () => {
    const status = { state: 'unreachable', folder: '/h/.claude', unreachable: { kind: 'no_ssh_key', user: 'ali' } } as const
    const decoded = decodeAgentToHub(JSON.stringify({ type: 'memoryStatus', status }))
    expect(decoded).toMatchObject({ type: 'memoryStatus', status: { unreachable: { kind: 'no_ssh_key', user: 'ali' } } })
    const old = decodeAgentToHub(JSON.stringify({ type: 'memoryStatus', status: { state: 'unreachable', folder: '/h/.claude' } }))
    expect(old).toMatchObject({ type: 'memoryStatus', status: { state: 'unreachable' } })
    expect(decodeAgentToHub(JSON.stringify({ type: 'memoryStatus', status: { ...status, unreachable: { kind: 'x', user: 'a' } } }))).toBeNull()
  })

  test('memory commands are not retried', () => {
    for (const name of ['memoryMoveLink', 'memoryWiden', 'memoryHandover'] as const) expect(NON_RETRYABLE.has(name)).toBe(true)
    expect(COMMAND_TIMEOUTS_MS.memoryHandover).toBe(600_000)
  })
})
