import { describe, expect, test } from 'bun:test'
import type { Exec } from '../src/index'
import { resolveEnvFrom } from '../src/accounts/env-from'

const replying =
  (out: string, code = 0): Exec =>
  () =>
    Promise.resolve({ code, out })

const message = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
  return ''
}

describe('envFrom', () => {
  test('resolves values without leaking them in errors', async () => {
    expect(await resolveEnvFrom({ GH_TOKEN: ['gh', 'auth', 'token'] }, replying('tok-123\n'), 10_000)).toEqual({ GH_TOKEN: 'tok-123' })
    const error = await message(resolveEnvFrom({ GH_TOKEN: ['gh'] }, replying('tok-123', 1), 10_000))
    expect(error).toContain('GH_TOKEN')
    expect(error).not.toContain('tok-123')
  })

  test('empty output and a throwing exec fail the same way', async () => {
    expect(await message(resolveEnvFrom({ A_KEY: ['x'] }, replying('  \n'), 10_000))).toBe('envFrom A_KEY failed')
    const throwing: Exec = () => Promise.reject(new Error('boom tok-9'))
    expect(await message(resolveEnvFrom({ A_KEY: ['x'] }, throwing, 10_000))).toBe('envFrom A_KEY failed')
  })

  test('passes the timeout to the command', async () => {
    const seen: (number | undefined)[] = []
    const exec: Exec = (_cmd, options) => {
      seen.push(options?.timeoutMs)
      return Promise.resolve({ code: 0, out: 'v' })
    }
    await resolveEnvFrom({ A_KEY: ['x'] }, exec, 7_000)
    expect(seen).toEqual([7_000])
  })

  test('best effort values are skipped when their command fails or prints nothing, and strict ones still fail', async () => {
    const optional = { GH_TOKEN: ['gh', 'auth', 'token'] }
    expect(await resolveEnvFrom({}, replying('tok-1\n'), 10_000, optional)).toEqual({ GH_TOKEN: 'tok-1' })
    expect(await resolveEnvFrom({}, replying('tok-1', 1), 10_000, optional)).toEqual({})
    expect(await resolveEnvFrom({}, replying('  '), 10_000, optional)).toEqual({})
    const throwing: Exec = () => Promise.reject(new Error('no gh'))
    expect(await resolveEnvFrom({}, throwing, 10_000, optional)).toEqual({})
    expect(await message(resolveEnvFrom({ A_KEY: ['x'] }, replying('', 1), 10_000, optional))).toBe('envFrom A_KEY failed')
  })
})
