import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { errorText, logError, realClock, runCommand, writeFileAtomic } from '../src/index'

const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-util-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('runCommand', () => {
  test('returns the exit code and merged output', async () => {
    const result = await runCommand(['sh', '-c', 'echo out; echo err >&2; exit 3'])
    expect(result.code).toBe(3)
    expect(result.out).toContain('out')
    expect(result.out).toContain('err')
  })

  test('discardStderr keeps only standard output', async () => {
    const result = await runCommand(['sh', '-c', 'echo out; echo err >&2'], { discardStderr: true })
    expect(result.out).toBe('out\n')
  })

  test('env replaces the environment and drops undefined values', async () => {
    const result = await runCommand(['sh', '-c', 'echo "[$A][$B]"'], { env: { A: '1', B: undefined, PATH: process.env.PATH } })
    expect(result.out).toBe('[1][]\n')
  })

  test('timeoutMs kills a hung command', async () => {
    const started = Date.now()
    const result = await runCommand(['sh', '-c', 'exec sleep 30'], { timeoutMs: 200 })
    expect(result.code).not.toBe(0)
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  test('timeoutMs returns even when a child keeps the output pipe open', async () => {
    const started = Date.now()
    const result = await runCommand(['sh', '-c', 'sleep 30 & while true; do sleep 1; done'], { timeoutMs: 300 })
    expect(result.timedOut).toBe(true)
    expect(Date.now() - started).toBeLessThan(3_000)
  })
})

describe('writeFileAtomic', () => {
  test('writes with mode 600 by default, creates folders and leaves no temp file', () => {
    const dir = tempDir()
    const file = join(dir, 'a', 'b.json')
    writeFileAtomic(file, '{"x":1}')
    expect(readFileSync(file, 'utf8')).toBe('{"x":1}')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readdirSync(join(dir, 'a'))).toEqual(['b.json'])
  })

  test('replaces an existing file and honours an explicit mode', () => {
    const dir = tempDir()
    const file = join(dir, 'f')
    writeFileAtomic(file, 'one')
    writeFileAtomic(file, 'two', 0o644)
    expect(readFileSync(file, 'utf8')).toBe('two')
    expect(statSync(file).mode & 0o777).toBe(0o644)
  })
})

describe('errorText and logError', () => {
  test('flattens whitespace and names the error class', () => {
    expect(errorText(new TypeError('bad\n  thing'))).toBe('TypeError: bad thing')
    expect(errorText('plain\ntext')).toBe('plain text')
  })

  test('appends a timestamped line to daemon.log and never throws', () => {
    const dir = tempDir()
    logError(dir, 'scope', new Error('boom'))
    expect(readFileSync(join(dir, 'daemon.log'), 'utf8')).toMatch(/^\S+ scope Error: boom\n$/)
    expect(() => {
      logError(join(dir, 'missing', 'deeper'), 'scope', new Error('x'))
    }).not.toThrow()
    expect(existsSync(join(dir, 'missing'))).toBe(false)
  })
})

describe('realClock', () => {
  test('schedules and cancels timers', async () => {
    let fired = 0
    realClock.setTimeout(() => (fired += 1), 5)
    const handle = realClock.setTimeout(() => (fired += 10), 5)
    realClock.clearTimeout(handle)
    await Bun.sleep(30)
    expect(fired).toBe(1)
    expect(Math.abs(realClock.now() - Date.now())).toBeLessThan(50)
  })
})
