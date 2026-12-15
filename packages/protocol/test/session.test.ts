import { describe, expect, test } from 'bun:test'
import { PROTOCOL_VERSION, USAGE_LABEL_MAX, USAGE_LIMITS_MAX, decodeAgentToHub, sessionInfoSchema, usageLimitSchema, usageSchema } from '../src/index'

const base = { tag: 't1', cwd: '/w', status: 'idle', connected: true, lastSeen: 1 }

describe('sessionInfoSchema provider', () => {
  test('a session without a provider is refused', () => {
    expect(sessionInfoSchema.safeParse(base).success).toBe(false)
  })

  test('an empty provider is refused', () => {
    expect(sessionInfoSchema.safeParse({ ...base, provider: '' }).success).toBe(false)
  })

  test('hello round-trips the provider of its sessions', () => {
    const hello = {
      type: 'hello',
      protocol: PROTOCOL_VERSION,
      machineId: 'm',
      name: 'M',
      version: '0.1.0',
      accounts: [],
      favorites: [],
      providers: [],
      sessions: [{ ...base, provider: 'claude' }],
    }
    const decoded = decodeAgentToHub(JSON.stringify(hello))
    expect(decoded).not.toBeNull()
    expect(JSON.stringify(decoded)).toContain('"provider":"claude"')
  })
})

describe('usage limits', () => {
  test('usage accepts limits and plan and caps the list', () => {
    const limit = { id: 'weekly_scoped:Fable', label: 'Fable', window: 'weekly', utilization: 2, resetsAt: '2026-12-12T08:59:59.912381+00:00' }
    expect(usageSchema.parse({ sevenDay: { utilization: 85 }, limits: [limit], plan: 'max' }).limits?.[0]?.label).toBe('Fable')
    expect(usageSchema.safeParse({ limits: Array.from({ length: USAGE_LIMITS_MAX + 1 }, () => limit) }).success).toBe(false)
    expect(usageLimitSchema.safeParse({ ...limit, window: 'hourly' }).success).toBe(false)
    expect(usageLimitSchema.safeParse({ ...limit, label: 'x'.repeat(USAGE_LABEL_MAX + 1) }).success).toBe(false)
  })
})
