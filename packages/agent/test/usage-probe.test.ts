import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseUsage, probeCwd, probeUsage, runUntil, usageArgv, usageEnv, usageRequest, type Account } from '../src/index'
import { rejection } from './support/exec'
import { cleanupDirs, tempDir } from './support/sessions'

const fixture = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'get-usage-response.json'), 'utf8')) as Record<string, unknown>
const scoped = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'get-usage-scoped.json'), 'utf8')) as Record<string, unknown>
const DEFAULT: Account = { id: 'default', isDefault: true, email: 'me@example.com' }
const OTHER: Account = { id: 'a1b2c3d4', isDefault: false, email: 'o@example.com', dir: '/tmp/acc/a1b2c3d4' }

afterEach(cleanupDirs)

function variant(change: (copy: { response: { request_id?: string; response: Record<string, unknown> } }) => void): unknown {
  const copy = structuredClone(fixture) as { response: { request_id?: string; response: Record<string, unknown> } }
  change(copy)
  return copy
}

describe('parseUsage', () => {
  test('reads both windows from the recorded control response', () => {
    expect(parseUsage(fixture)).toEqual({
      fiveHour: { utilization: 9, resetsAt: '2026-10-29T02:00:00.788533+00:00' },
      sevenDay: { utilization: 75, resetsAt: '2026-10-31T09:00:00.788557+00:00' },
      plan: 'max',
    })
  })

  test('rejects errors, other request ids and unavailable limits', () => {
    expect(parseUsage({ type: 'control_response', response: { subtype: 'error', request_id: 'scherff-usage', error: 'x' } })).toBeUndefined()
    expect(parseUsage(variant((f) => (f.response.request_id = 'other')))).toBeUndefined()
    expect(parseUsage(variant((f) => (f.response.response.rate_limits_available = false)))).toBeUndefined()
    expect(parseUsage(variant((f) => (f.response.response.rate_limits = { five_hour: null, seven_day: null })))).toBeUndefined()
    expect(parseUsage(null)).toBeUndefined()
  })

  test('keeps a window without a reset time', () => {
    const f = variant((copy) => {
      const limits = copy.response.response.rate_limits as { five_hour: { resets_at: string | null } }
      limits.five_hour.resets_at = null
    })
    expect(parseUsage(f)?.fiveHour).toEqual({ utilization: 9 })
  })
})

interface ScopedPayload {
  rate_limits: { seven_day: unknown; limits?: unknown[] }
}

function variantOf(base: Record<string, unknown>, change: (payload: ScopedPayload) => void): unknown {
  const copy = structuredClone(base) as { response: { response: ScopedPayload } }
  change(copy.response.response)
  return copy
}

describe('parseUsage limits', () => {
  test('reads the Fable limit and the plan from the scoped response', () => {
    expect(parseUsage(scoped)).toEqual({
      sevenDay: { utilization: 85, resetsAt: '2026-12-12T08:59:59.912223+00:00' },
      limits: [{ id: 'weekly_scoped:Fable', label: 'Fable', window: 'weekly', utilization: 2, resetsAt: '2026-12-12T08:59:59.912381+00:00', scoped: true }],
      plan: 'max',
    })
  })

  test('falls back to model_scoped only when limits is missing', () => {
    const noLimits = variantOf(scoped, (p) => delete p.rate_limits.limits)
    expect(parseUsage(noLimits)?.limits).toEqual([
      { id: 'model:Fable', label: 'Fable', window: 'weekly', utilization: 2, resetsAt: '2026-12-12T08:59:59.912381+00:00', scoped: true },
    ])
  })

  test('keeps an unscoped limit whose window has no general window', () => {
    const noWeekly = variantOf(scoped, (p) => (p.rate_limits.seven_day = null))
    expect(parseUsage(noWeekly)?.limits?.map((l) => l.label ?? 'none')).toEqual(['none', 'Fable'])
  })

  test('old fixture still parses to the two windows only', () => {
    expect(parseUsage(fixture)).toEqual({
      fiveHour: { utilization: 9, resetsAt: '2026-10-29T02:00:00.788533+00:00' },
      sevenDay: { utilization: 75, resetsAt: '2026-10-31T09:00:00.788557+00:00' },
      plan: 'max',
    })
  })
})

describe('probe command', () => {
  test('argv strips the tag and uses the stream-json flags with no session persistence', () => {
    expect(usageArgv('/bin/claude')).toEqual([
      'env',
      '-u',
      'SCHERFF_TAG',
      '/bin/claude',
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
    ])
    expect(JSON.parse(usageRequest())).toEqual({
      type: 'control_request',
      request_id: 'scherff-usage',
      request: { subtype: 'get_usage', skip_behaviors: true },
    })
  })

  test('env: the default account drops CLAUDE_CONFIG_DIR, others set it, the tag is always removed', () => {
    const base = { SCHERFF_TAG: 't', CLAUDE_CONFIG_DIR: '/x', PATH: '/bin' }
    expect(usageEnv(DEFAULT, base)).toEqual({ PATH: '/bin' })
    expect(usageEnv(OTHER, base)).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/tmp/acc/a1b2c3d4' })
  })

  test('probeUsage passes argv, env and input and parses the matched message', async () => {
    const seen: { argv: string[]; env: Record<string, string | undefined>; cwd: string; input: string; timeout: number }[] = []
    const usage = await probeUsage(OTHER, '/bin/claude', '/tmp/probe-cwd', (argv, env, cwd, input, timeout, match) => {
      seen.push({ argv, env, cwd, input, timeout })
      expect(match({ type: 'system' })).toBe(false)
      expect(match(fixture)).toBe(true)
      return Promise.resolve(fixture)
    })
    expect(usage?.sevenDay?.utilization).toBe(75)
    const call = seen[0]
    expect(call?.timeout).toBe(20_000)
    expect(call?.cwd).toBe('/tmp/probe-cwd')
    expect(call?.argv).toEqual(usageArgv('/bin/claude'))
    expect(call?.input).toBe(usageRequest())
    expect(call?.env.CLAUDE_CONFIG_DIR).toBe('/tmp/acc/a1b2c3d4')
    expect(call?.env.SCHERFF_TAG).toBeUndefined()
  })

  test('probeUsage surfaces runner errors and returns undefined for an unusable reply', async () => {
    expect(await rejection(probeUsage(DEFAULT, 'x', '/tmp', () => Promise.reject(new Error('boom'))))).toBe('boom')
    expect(await probeUsage(DEFAULT, 'x', '/tmp', () => Promise.resolve(undefined))).toBeUndefined()
  })
})

test('probeCwd creates a private dir under the scherff home', () => {
  const home = tempDir()
  const dir = probeCwd(home)
  expect(dir).toBe(join(home, 'probe-cwd'))
  expect(statSync(dir).mode & 0o777).toBe(0o700)
  expect(probeCwd(home)).toBe(dir)
})

describe('runUntil', () => {
  const script = (dir: string, name: string, body: string) => {
    const path = join(dir, name)
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
    return path
  }
  const env = { PATH: process.env.PATH }
  const isControl = (m: unknown) => (m as { type?: string } | null)?.type === 'control_response'

  test('returns the matching line, skipping noise, and ends the process', async () => {
    const dir = tempDir()
    const reply = JSON.stringify(fixture)
    const bin = script(
      dir,
      'ok.sh',
      `echo $$ > ${dir}/pid\nread line\necho "$line" > ${dir}/input\npwd > ${dir}/cwd\necho '{"type":"system","subtype":"hook_started"}'\necho 'noise'\necho '${reply}'\ncat > /dev/null`,
    )
    const msg = await runUntil([bin], env, dir, usageRequest(), 60_000, isControl)
    expect(parseUsage(msg)?.fiveHour?.utilization).toBe(9)
    expect(readFileSync(join(dir, 'input'), 'utf8').trim()).toBe(usageRequest().trim())
    expect(realpathSync(readFileSync(join(dir, 'cwd'), 'utf8').trim())).toBe(realpathSync(dir))
    expect(() => process.kill(Number(readFileSync(join(dir, 'pid'), 'utf8').trim()), 0)).toThrow()
  })

  test('kills a hung process at the timeout', async () => {
    const dir = tempDir()
    const bin = script(dir, 'hang.sh', `trap '' TERM\nwhile true; do sleep 1; done`)
    const started = Date.now()
    expect(await rejection(runUntil([bin], env, dir, usageRequest(), 300, () => true))).toBe('usage probe timed out after 300 ms')
    expect(Date.now() - started).toBeLessThan(3_000)
  })

  test('a timeout still rejects when a child keeps the output pipe open', async () => {
    const dir = tempDir()
    const bin = script(dir, 'orphan.sh', `sleep 30 &\nwhile true; do sleep 1; done`)
    const started = Date.now()
    expect(await rejection(runUntil([bin], env, dir, usageRequest(), 300, () => false))).toBe('usage probe timed out after 300 ms')
    expect(Date.now() - started).toBeLessThan(3_000)
  })

  test('an exit without a reply throws with the exit code only', async () => {
    const dir = tempDir()
    const bin = script(dir, 'fail.sh', `echo SECRET_OUT\necho SECRET_ERR >&2\nexit 3`)
    expect(await rejection(runUntil([bin], env, dir, usageRequest(), 5_000, () => false))).toBe('usage probe exited 3 without a reply')
  })

  test('a probe that exits before reading its input still reports the exit code', async () => {
    const dir = tempDir()
    const bin = script(dir, 'deaf.sh', `exit 3`)
    expect(await rejection(runUntil([bin], env, dir, 'x'.repeat(1 << 20), 5_000, () => false))).toBe('usage probe exited 3 without a reply')
  })

  test('a missing binary behind env throws', async () => {
    const dir = tempDir()
    expect(await rejection(runUntil(usageArgv(join(dir, 'missing')), env, dir, usageRequest(), 5_000, () => true))).toBe(
      'usage probe exited 127 without a reply',
    )
  })
})
