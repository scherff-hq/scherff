import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { USAGE_LIMITS_MAX, usageSchema } from '@scherff/protocol'
import { parseAntigravityUsage, probeAcpUsage } from '../src/acp/usage'
import type { Exec, ExecOptions } from '../src/index'

const readFixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8')

const agyWith = (buckets: unknown[], name = 'Gemini Models') =>
  JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name, buckets }] } } })

describe('acp usage', () => {
  test('reads every bucket as a labelled limit', () => {
    expect(parseAntigravityUsage(readFixture('agy-usage.json'), 0)).toEqual({
      loggedIn: true,
      usage: {
        limits: [
          { id: 'gemini-weekly', label: 'Gemini Models', window: 'weekly', utilization: expect.closeTo(99.535, 2) as number, resetsAt: '2026-12-14T09:15:41Z' },
        ],
      },
    })
  })

  test('a sign-in error means logged out', () => {
    const out = 'Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.'
    expect(parseAntigravityUsage(out, 1)).toEqual({ loggedIn: false })
    expect(() => parseAntigravityUsage('boom', 2)).toThrow()
    expect(() => parseAntigravityUsage('not json', 0)).toThrow()
  })

  test('clamps, truncates and survives noise', () => {
    const many = agyWith(Array.from({ length: 20 }, (_, i) => ({ id: `b${String(i)}`, window: 'daily', remaining_fraction: i === 0 ? 1.4 : -0.2 })))
    const parsed = parseAntigravityUsage(`warning: something\n${many}`, 0)
    expect(parsed.loggedIn && parsed.usage?.limits?.length).toBe(USAGE_LIMITS_MAX)
    expect(parsed.loggedIn && parsed.usage?.limits?.map((l) => l.utilization).slice(0, 2)).toEqual([0, 100])
    expect(parseAntigravityUsage(agyWith([]), 0)).toEqual({ loggedIn: true, usage: undefined })
    const long = parseAntigravityUsage(agyWith([{ id: 'x', window: 'odd', remaining_fraction: 0.5, reset_time: 'never' }], 'x'.repeat(200)), 0)
    expect(usageSchema.safeParse((long as { usage: unknown }).usage).success).toBe(true)
    expect(long.loggedIn && long.usage?.limits?.[0]).toEqual({ id: 'x', label: 'x'.repeat(80), window: 'other', utilization: 50 })
  })

  test('probe runs the configured command with the given env and timeout', async () => {
    const calls: { cmd: string[]; options?: ExecOptions | undefined }[] = []
    const exec: Exec = (cmd, options) => (calls.push({ cmd, options }), Promise.resolve({ code: 1, out: 'Error: Please sign in to view account usage.' }))
    const usage = { cmd: ['agy', 'usage', '--json'], format: 'antigravity' as const, timeoutMs: 20_000 }
    expect(await probeAcpUsage(usage, { HOME: '/tmp/h', SCHERFF_TAG: 't' }, exec)).toEqual({ loggedIn: false })
    expect(calls[0]).toEqual({ cmd: ['agy', 'usage', '--json'], options: { env: { HOME: '/tmp/h' }, timeoutMs: 20_000 } })
  })
})
