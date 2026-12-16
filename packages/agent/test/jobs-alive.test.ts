import { describe, expect, test } from 'bun:test'
import { inspectWithPs, parsePs, parseProcStat, processAlive, processStart, PS_ENV } from '../src/index'

describe('processAlive', () => {
  test('this process is alive', () => {
    expect(processAlive(process.pid)).toBe(true)
  })

  test('a running child is alive and a finished one is not', async () => {
    const child = Bun.spawn(['sleep', '30'], { stdout: 'ignore', stderr: 'ignore' })
    expect(processAlive(child.pid)).toBe(true)
    child.kill()
    await child.exited
    expect(processAlive(child.pid)).toBe(false)
  })

  test('a process that was reaped is gone', async () => {
    const child = Bun.spawn(['true'])
    await child.exited
    expect(processAlive(child.pid)).toBe(false)
  })

  test('the start time of a live process is known and a missing one has none', async () => {
    expect(processStart(process.pid)).toBeTruthy()
    const child = Bun.spawn(['true'])
    await child.exited
    expect(processStart(child.pid)).toBeUndefined()
  })

  test('a pid whose start time differs from the recorded one is another process', () => {
    const start = processStart(process.pid)
    expect(processAlive(process.pid, start)).toBe(true)
    expect(processAlive(process.pid, 'ticks:1')).toBe(false)
    expect(processAlive(process.pid, 'ps:Thu Jan 1 00:00:00 1970')).toBe(false)
  })

  test('a process owned by someone else is still compared with its recorded start', () => {
    expect(processAlive(1)).toBe(true)
    expect(processAlive(1, 'ticks:1')).toBe(false)
    expect(processAlive(1, 'ps:Thu Jan 1 00:00:00 1970')).toBe(false)
  })

  test('a start recorded in an older format is unknown and falls back to plain liveness', () => {
    expect(processAlive(process.pid, 'Thu Jan  1 00:00:00 1970')).toBe(true)
  })
})

describe('start parsing', () => {
  test('the start ticks are field 22 even when the command name has spaces and parentheses', () => {
    const stat = '4242 (my (odd) cmd) S 1 4242 4242 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 1 0 987654 1000 100 18446744073709551615'
    expect(parseProcStat(stat)).toEqual({ zombie: false, start: 'ticks:987654' })
  })

  test('a zombie state is reported and malformed text is refused', () => {
    expect(parseProcStat('7 (x) Z 1 7 7 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 55 0 0 0')).toEqual({ zombie: true, start: 'ticks:55' })
    expect(parseProcStat('7 (x) S 1')).toBeUndefined()
    expect(parseProcStat('garbage')).toBeUndefined()
  })

  test('ps output keeps the state and collapses the spaces of the start time', () => {
    expect(parsePs('Ss   Mon Dec  7 10:00:00 2026\n')).toEqual({ zombie: false, start: 'ps:Mon Dec 7 10:00:00 2026' })
    expect(parsePs('Z+ Mon Dec  7 10:00:00 2026')).toMatchObject({ zombie: true })
    expect(parsePs('')).toBeUndefined()
  })
})

describe('ps environment', () => {
  test('the start read through ps does not depend on the locale or time zone of the caller', () => {
    const baseline = inspectWithPs(process.pid, { ...process.env, TZ: 'UTC', LC_ALL: 'C' })?.start
    expect(baseline).toBeTruthy()
    expect(inspectWithPs(process.pid, { ...process.env, TZ: 'Pacific/Kiritimati', LC_ALL: 'tr_TR.UTF-8', LANG: 'tr_TR.UTF-8' })?.start).toBe(baseline)
  })

  test('the ps environment pins the locale and the time zone', () => {
    expect(PS_ENV).toEqual({ LC_ALL: 'C', TZ: 'UTC' })
  })
})
