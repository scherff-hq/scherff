import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createToolkitSecrets } from '../../src/index'
import { rejection } from '../support/helpers'

let home = ''

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tk-'))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

const dir = (): string => join(home, 'toolkit')

describe('toolkit secrets', () => {
  test('an unknown entry has no secrets and nothing is written for a read', async () => {
    const secrets = createToolkitSecrets(home)
    expect(await secrets.get('a')).toEqual({ headers: {}, env: {} })
    expect(await secrets.names('a')).toEqual([])
    expect(() => readdirSync(dir())).toThrow()
  })

  test('values are stored in a 600 file inside a 700 folder and no temporary file is left', async () => {
    const secrets = createToolkitSecrets(home)
    await secrets.set('a', 'header', 'Authorization', 'Bearer x')
    await secrets.set('a', 'env', 'KEY', 'v')
    expect(statSync(join(dir(), 'secrets.json')).mode & 0o777).toBe(0o600)
    expect(statSync(dir()).mode & 0o777).toBe(0o700)
    expect(readdirSync(dir())).toEqual(['secrets.json'])
    expect(await secrets.get('a')).toEqual({ headers: { Authorization: 'Bearer x' }, env: { KEY: 'v' } })
    expect(await secrets.names('a')).toEqual(['Authorization', 'KEY'])
  })

  test('an empty value clears one secret, keep drops the names that are gone and remove drops the entry', async () => {
    const secrets = createToolkitSecrets(home)
    await secrets.set('a', 'header', 'One', '1')
    await secrets.set('a', 'header', 'Two', '2')
    await secrets.set('a', 'header', 'One', '')
    expect((await secrets.get('a')).headers).toEqual({ Two: '2' })
    await secrets.keep('a', 'header', ['Three'])
    expect((await secrets.get('a')).headers).toEqual({})
    await secrets.replace('b', { headers: { H: 'h' }, env: {} })
    await secrets.remove('b')
    expect(await secrets.names('b')).toEqual([])
  })

  test('simultaneous writes all land', async () => {
    const secrets = createToolkitSecrets(home)
    await Promise.all(Array.from({ length: 20 }, (_, i) => secrets.set(`e${String(i)}`, 'header', 'H', String(i))))
    for (let i = 0; i < 20; i++) expect((await secrets.get(`e${String(i)}`)).headers.H).toBe(String(i))
    expect(readdirSync(dir())).toEqual(['secrets.json'])
  })

  test('a damaged file is reported and left as it is instead of being overwritten', async () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(join(dir(), 'secrets.json'), '{ not json')
    const secrets = createToolkitSecrets(home)
    await rejection(secrets.set('a', 'header', 'H', 'v'))
    expect(readFileSync(join(dir(), 'secrets.json'), 'utf8')).toBe('{ not json')
  })

  test('a second instance on the same folder sees what the first wrote', async () => {
    await createToolkitSecrets(home).set('a', 'env', 'K', 'v')
    expect((await createToolkitSecrets(home).get('a')).env).toEqual({ K: 'v' })
  })
})
