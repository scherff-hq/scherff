import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dir, '..', '..')
const entrypoint = join(root, 'deploy', 'docker-entrypoint.sh')
let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'scherff-deploy-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function runEntrypoint(env: Record<string, string>) {
  const result = Bun.spawnSync(['sh', entrypoint, 'echo', 'started'], { env: { PATH: process.env.PATH ?? '', SCHERFF_HUB_DIR: dir, ...env } })
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() }
}

function parseEnv(file: string): Record<string, string> {
  const pairs = readFileSync(join(root, file), 'utf8')
    .split('\n')
    .filter((line) => line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)] as const)
  return Object.fromEntries(pairs)
}

test('the localhost example sets every variable the compose file requires', () => {
  const values = parseEnv('.env.localhost.example')
  for (const name of ['SCHERFF_SITE', 'SCHERFF_PUBLIC_ORIGIN', 'POSTGRES_PASSWORD']) expect(values[name]).toBeTruthy()
})

test('the entrypoint writes a private hub.json from the environment', () => {
  const result = runEntrypoint({ SCHERFF_PUBLIC_ORIGIN: 'http://localhost', POSTGRES_PASSWORD: 'pw' })
  expect(result.code).toBe(0)
  expect(result.out).toContain('started')
  const config = JSON.parse(readFileSync(join(dir, 'hub.json'), 'utf8')) as { adapters: { options: { publicOrigin: string } }[] }
  expect(config.adapters[0]?.options.publicOrigin).toBe('http://localhost')
})

test('a custom config that is missing stops the hub with a clear message', () => {
  const result = runEntrypoint({ SCHERFF_CUSTOM_CONFIG: '1' })
  expect(result.code).toBe(1)
  expect(result.err).toContain('SCHERFF_CUSTOM_CONFIG=1')
})

test('a custom config that is present starts the hub unchanged', () => {
  writeFileSync(join(dir, 'hub.json'), '{"custom":true}\n', { mode: 0o600 })
  const result = runEntrypoint({ SCHERFF_CUSTOM_CONFIG: '1' })
  expect(result.code).toBe(0)
  expect(readFileSync(join(dir, 'hub.json'), 'utf8')).toBe('{"custom":true}\n')
})

test('an unreadable Firebase key is reported but does not stop the hub', () => {
  const key = join(dir, 'fcm.json')
  writeFileSync(key, '{}', { mode: 0o600 })
  chmodSync(key, 0o000)
  const result = runEntrypoint({ SCHERFF_PUBLIC_ORIGIN: 'http://localhost', POSTGRES_PASSWORD: 'pw', SCHERFF_FCM_SERVICE_ACCOUNT_FILE: key })
  expect(result.code).toBe(0)
  expect(result.err).toContain('push notifications stay off')
})
