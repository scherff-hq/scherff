import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileLog, maskSecrets, realClock } from '../../src/index'

const dirs: string[] = []
const logFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sh-'))
  dirs.push(dir)
  return join(dir, 'hub.log')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('fileLog', () => {
  test('writes an ISO-stamped line with the scope and the message', () => {
    const file = logFile()
    fileLog(file)('adapter:web')(new Error('boom'))
    const line = readFileSync(file, 'utf8')
    expect(line).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z adapter:web Error: boom\n/)
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  test('accepts plain values and appends', () => {
    const file = logFile()
    const log = fileLog(file)('core')
    log('one')
    log({ a: 1 })
    expect(readFileSync(file, 'utf8').split('\n').filter(Boolean)).toHaveLength(2)
  })

  test('masks bearer tokens and a database url password', () => {
    const file = logFile()
    fileLog(file)('core')('auth Bearer abc.DEF-123 failed for postgres://hub:s3cret@db.example:5432/hub')
    const text = readFileSync(file, 'utf8')
    expect(text).not.toContain('abc.DEF-123')
    expect(text).not.toContain('s3cret')
    expect(text).toContain('postgres://hub:***@db.example:5432/hub')
    expect(text).toContain('Bearer ***')
  })

  test('a logging failure never throws', () => {
    expect(() => {
      fileLog('/nonexistent-dir-sh/x/hub.log')('core')('x')
    }).not.toThrow()
  })
})

describe('maskSecrets', () => {
  test('leaves text without secrets alone and masks postgresql urls', () => {
    expect(maskSecrets('plain sqlite:/x/hub.db')).toBe('plain sqlite:/x/hub.db')
    expect(maskSecrets('postgresql://u:p%40ss@h/db')).toBe('postgresql://u:***@h/db')
    expect(maskSecrets('bearer tok123')).toBe('bearer ***')
  })

  test('masks credentials in remote urls of any scheme', () => {
    expect(maskSecrets('fatal: unable to access https://user:ghp_abc@github.com/o/r.git')).toBe('fatal: unable to access https://user:***@github.com/o/r.git')
    expect(maskSecrets('failed https://ghp_abc123@github.com/o/r.git')).toBe('failed https://***@github.com/o/r.git')
    expect(maskSecrets('ssh://git@github.com/o/r.git')).toBe('ssh://git@github.com/o/r.git')
  })
})

describe('realClock', () => {
  test('reads the system time', () => {
    expect(Math.abs(realClock.now() - Date.now())).toBeLessThan(1000)
  })
})
