import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from '../src/cli'
import { createLoginLinks } from '../src/server/auth/login-links'
import { createPairCodes } from '../src/server/auth/pair-routes'
import { readGeneration, verifyPassword } from '../src/server/auth/password'
import { cleanRigs, rig } from '@scherff/sdk/testing'

afterEach(cleanRigs)

function setup(options: Record<string, unknown> | null = { publicOrigin: 'https://panel.example.test', basePath: '/p/' }): {
  home: string
  dataDir: string
  out: string[]
  err: string[]
  run: (args: string[], stdin?: string) => Promise<number>
} {
  const { dataDir } = rig()
  const home = join(dataDir, '..')
  if (options !== null) writeFileSync(join(home, 'hub.json'), JSON.stringify({ adapters: [{ module: '@scherff/adapter-web', options }] }), { mode: 0o600 })
  const out: string[] = []
  const err: string[] = []
  const run = (args: string[], stdin = ''): Promise<number> =>
    runCli(args, { SCHERFF_HUB_DIR: home }, { out: (line) => out.push(line), err: (line) => err.push(line), readStdin: () => Promise.resolve(stdin) })
  return { home, dataDir: join(home, 'adapters', 'web'), out, err, run }
}

test('password reads stdin, writes a 0600 hash and never prints the password', async () => {
  const s = setup()
  expect(await s.run(['password'], 'my long secret phrase\n')).toBe(0)
  expect(await verifyPassword(s.dataDir, 'my long secret phrase')).toBe(true)
  expect(statSync(join(s.dataDir, 'password')).mode & 0o777).toBe(0o600)
  expect(statSync(s.dataDir).mode & 0o777).toBe(0o700)
  expect(JSON.stringify([s.out, s.err])).not.toContain('secret')
})

test('a short password is refused with exit 1 and no password is printed', async () => {
  const s = setup()
  expect(await s.run(['password'], 'too short\n')).toBe(1)
  expect(s.err.join('\n')).toContain('at least 12')
  expect(s.err.join('\n')).not.toContain('too short')
})

test('login-link prints one link built from the configured origin and base path', async () => {
  const s = setup()
  expect(await s.run(['login-link'])).toBe(0)
  expect(s.out).toHaveLength(1)
  const url = new URL(s.out[0] ?? '')
  expect(url.origin + url.pathname).toBe('https://panel.example.test/p/login')
  const links = createLoginLinks(rig().ctx.kv, s.dataDir)
  expect(await links.redeem(url.searchParams.get('t') ?? '')).toBe(true)
})

test('a missing adapter entry and unknown commands fail clearly', async () => {
  const s = setup(null)
  mkdirSync(s.dataDir, { recursive: true })
  expect(await s.run(['login-link'])).toBe(1)
  expect(s.err.join('\n')).toContain('adapter-web')
  const t = setup()
  expect(await t.run(['nope'])).toBe(2)
  expect(await t.run([])).toBe(2)
})

test('revoke signs every web session out and prints one line', async () => {
  const s = setup()
  const before = readGeneration(s.dataDir)
  expect(await s.run(['revoke'])).toBe(0)
  expect(readGeneration(s.dataDir)).toBe(before + 1)
  expect(s.out).toEqual(['Every web session and every paired device is signed out'])
  expect(readGeneration(s.dataDir, 'device-generation')).toBe(1)
  expect(s.err).toEqual([])
  expect(statSync(join(s.dataDir, 'auth-generation')).mode & 0o777).toBe(0o600)
})

test('password signs the web sessions out and leaves the devices alone', async () => {
  const s = setup()
  expect(await s.run(['password'], 'my long secret phrase\n')).toBe(0)
  expect(readGeneration(s.dataDir)).toBe(1)
  expect(readGeneration(s.dataDir, 'device-generation')).toBe(0)
})

test('pair-link prints one link from the configured origin and base path that pairs once', async () => {
  const s = setup()
  expect(await s.run(['pair-link'])).toBe(0)
  expect(s.out).toHaveLength(1)
  expect(s.out[0]).toMatch(/^https:\/\/panel\.example\.test\/p\/pair#c=[A-Za-z0-9_-]{43}$/)
  const code = (s.out[0] ?? '').split('#c=')[1] ?? ''
  const codes = createPairCodes(rig().ctx.kv, s.dataDir)
  expect(await codes.redeem(code)).toBe(true)
  expect(await codes.redeem(code)).toBe(false)
  expect(JSON.stringify(readdirSync(s.dataDir).map((name) => readFileSync(join(s.dataDir, name), 'utf8')))).not.toContain(code)
})

test.each(['revoke', 'password'])('%s makes a pairing link that is still open useless', async (command) => {
  const s = setup()
  await s.run(['pair-link'])
  const code = (s.out[0] ?? '').split('#c=')[1] ?? ''
  expect(await s.run([command], 'my long secret phrase\n')).toBe(0)
  expect(await createPairCodes(rig().ctx.kv, s.dataDir).redeem(code)).toBe(false)
})

test('pair-link without an adapter-web entry fails clearly', async () => {
  const s = setup(null)
  expect(await s.run(['pair-link'])).toBe(1)
  expect(s.err.join('\n')).toContain('adapter-web')
})

test('revoke needs no adapter-web entry and no other adapter', async () => {
  const s = setup(null)
  expect(await s.run(['revoke'])).toBe(0)
  expect(readGeneration(s.dataDir)).toBe(1)
})

test('revoke leaves the password in place', async () => {
  const s = setup()
  await s.run(['password'], 'my long secret phrase\n')
  expect(await s.run(['revoke'])).toBe(0)
  expect(await verifyPassword(s.dataDir, 'my long secret phrase')).toBe(true)
})
