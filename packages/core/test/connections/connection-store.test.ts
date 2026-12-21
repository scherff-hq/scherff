import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createConnectionSecrets, createToolkitSecrets, loadConnections, saveConnections } from '../../src/index'
import { eachStore } from '../support/stores'

let home = ''

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cs-'))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

describe('connection store', () => {
  eachStore('connections round trip through the settings key and a missing value is an empty list, a broken one is told apart', async (env) => {
    const { settings } = await env.open()
    expect(await loadConnections(settings)).toEqual([])
    const list = [{ id: 'abcd1234', kind: 'anthropic', label: 'Work', off: ['mac'] }]
    await saveConnections(settings, list as never)
    expect(await loadConnections(settings)).toEqual(list as never)
    await settings.set('connections', '{nope')
    expect(await loadConnections(settings)).toBeUndefined()
  })

  eachStore('a connection saved before the off list existed loads with nothing switched off', async (env) => {
    const { settings } = await env.open()
    await settings.set('connections', JSON.stringify([{ id: 'abcd1234', kind: 'anthropic', label: 'Old' }]))
    expect(await loadConnections(settings)).toEqual([{ id: 'abcd1234', kind: 'anthropic', label: 'Old', off: [] } as never])
  })

  test('the key is stored in a 600 file inside a 700 folder', async () => {
    const secrets = createConnectionSecrets(home)
    await secrets.replace('abcd1234', { headers: { 'x-api-key': 'sk-ant-test-0000000000000000' }, env: {} })
    expect(statSync(join(home, 'connections', 'secrets.json')).mode & 0o777).toBe(0o600)
    expect(statSync(join(home, 'connections')).mode & 0o777).toBe(0o700)
    expect((await secrets.get('abcd1234')).headers['x-api-key']).toBe('sk-ant-test-0000000000000000')
  })

  test('the toolkit secrets file still loads as before', async () => {
    mkdirSync(join(home, 'toolkit'))
    writeFileSync(
      join(home, 'toolkit', 'secrets.json'),
      JSON.stringify({ version: 1, entries: { a: { headers: { Authorization: 'Bearer x' }, env: { K: 'v' } } } }),
      { mode: 0o600 },
    )
    expect(await createToolkitSecrets(home).get('a')).toEqual({ headers: { Authorization: 'Bearer x' }, env: { K: 'v' } })
  })
})
