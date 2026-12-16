import { afterEach, expect, test } from 'bun:test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sessionCookie } from '../src/server/auth/cookies'
import { issueLoginLink, createLoginLinks } from '../src/server/auth/login-links'
import { PASSWORD_MIN_LENGTH, readGeneration, setPassword, verifyPassword } from '../src/server/auth/password'
import { createRateLimit } from '../src/server/auth/rate-limit'
import { createSessions } from '../src/server/auth/sessions'
import { cleanRigs, rejection, rig } from '@scherff/sdk/testing'

afterEach(cleanRigs)

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

function clock(start = 1_000_000): { now: () => number; advance: (ms: number) => void } {
  let time = start
  return {
    now: () => time,
    advance: (ms) => {
      time += ms
    },
  }
}

test('a password shorter than 12 characters is refused and nothing is written', async () => {
  const { dataDir } = rig()
  const error = await rejection(setPassword(dataDir, 'x'.repeat(PASSWORD_MIN_LENGTH - 1)))
  expect(error.message).toContain('at least 12')
  expect(await Bun.file(join(dataDir, 'password')).exists()).toBe(false)
  expect(readGeneration(dataDir)).toBe(0)
})

test('the password is stored as an argon2id hash in a 0600 file and verifies only itself', async () => {
  const { dataDir } = rig()
  await setPassword(dataDir, 'correct horse battery')
  const file = join(dataDir, 'password')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  const stored = readFileSync(file, 'utf8')
  expect(stored).toStartWith('$argon2id$')
  expect(stored).not.toContain('horse')
  expect(await verifyPassword(dataDir, 'correct horse battery')).toBe(true)
  expect(await verifyPassword(dataDir, 'correct horse batterz')).toBe(false)
  expect(await verifyPassword(dataDir, '')).toBe(false)
})

test('no password file means no password verifies', async () => {
  const { dataDir } = rig()
  expect(await verifyPassword(dataDir, 'anything at all here')).toBe(false)
})

test('setting a password bumps the generation each time', async () => {
  const { dataDir } = rig()
  await setPassword(dataDir, 'first password here')
  expect(readGeneration(dataDir)).toBe(1)
  await setPassword(dataDir, 'second password here')
  expect(readGeneration(dataDir)).toBe(2)
  expect(statSync(join(dataDir, 'auth-generation')).mode & 0o777).toBe(0o600)
})

test('five attempts block that address for 15 minutes and other addresses are unaffected', () => {
  const time = clock()
  const limit = createRateLimit({ now: time.now })
  for (let i = 0; i < 5; i++) expect(limit.attempt('1.1.1.1')).toBeDefined()
  expect(limit.attempt('1.1.1.1')).toBeUndefined()
  expect(limit.attempt('2.2.2.2')).toBeDefined()
  time.advance(14 * MINUTE)
  expect(limit.attempt('1.1.1.1')).toBeUndefined()
  time.advance(2 * MINUTE)
  expect(limit.attempt('1.1.1.1')).toBeDefined()
})

test('attempts older than 15 minutes do not count', () => {
  const time = clock()
  const limit = createRateLimit({ now: time.now })
  for (let i = 0; i < 4; i++) limit.attempt('1.1.1.1')
  time.advance(16 * MINUTE)
  for (let i = 0; i < 5; i++) expect(limit.attempt('1.1.1.1')).toBeDefined()
})

test('a released attempt frees its slot for both limits', () => {
  const time = clock()
  const limit = createRateLimit({ now: time.now, overall: 5 })
  for (let i = 0; i < 4; i++) limit.attempt('1.1.1.1')
  limit.attempt('1.1.1.1')?.()
  expect(limit.attempt('1.1.1.1')).toBeDefined()
  expect(limit.attempt('1.1.1.1')).toBeUndefined()
  expect(limit.attempt('2.2.2.2')).toBeUndefined()
})

test('fifty attempts within an hour block every address', () => {
  const time = clock()
  const limit = createRateLimit({ now: time.now })
  for (let i = 0; i < 50; i++) expect(limit.attempt(`10.0.${String(i)}.1`)).toBeDefined()
  expect(limit.attempt('9.9.9.9')).toBeUndefined()
  time.advance(61 * MINUTE)
  expect(limit.attempt('9.9.9.9')).toBeDefined()
})

test('a login link redeems once and its file holds only the hash', async () => {
  const { dataDir, ctx } = rig()
  const time = clock()
  const link = issueLoginLink(dataDir, 'https://panel.example.test', '/p/', time.now())
  const url = new URL(link)
  expect(url.origin).toBe('https://panel.example.test')
  expect(url.pathname).toBe('/p/login')
  const token = url.searchParams.get('t') ?? ''
  expect(token.length).toBeGreaterThanOrEqual(43)
  const file = join(dataDir, 'login-links')
  expect(readFileSync(file, 'utf8')).not.toContain(token)
  expect(statSync(file).mode & 0o777).toBe(0o600)
  const links = createLoginLinks(ctx.kv, dataDir, time.now)
  expect(await links.redeem(token)).toBe(true)
  expect(await links.redeem(token)).toBe(false)
})

test('concurrent redemptions of one link let exactly one through', async () => {
  const { dataDir, ctx } = rig()
  const token = new URL(issueLoginLink(dataDir, 'https://a.test', '/')).searchParams.get('t') ?? ''
  const links = createLoginLinks(ctx.kv, dataDir)
  const results = await Promise.all([links.redeem(token), links.redeem(token), links.redeem(token)])
  expect(results.filter(Boolean).length).toBe(1)
})

test('a login link expires after 10 minutes and an unknown token never redeems', async () => {
  const { dataDir, ctx } = rig()
  const time = clock()
  const token = new URL(issueLoginLink(dataDir, 'https://a.test', '/', time.now())).searchParams.get('t') ?? ''
  const links = createLoginLinks(ctx.kv, dataDir, time.now)
  expect(await links.redeem('x'.repeat(43))).toBe(false)
  expect(await links.redeem('')).toBe(false)
  time.advance(10 * MINUTE + 1)
  expect(await links.redeem(token)).toBe(false)
})

test('issuing a link prunes expired lines', () => {
  const { dataDir } = rig()
  const time = clock()
  issueLoginLink(dataDir, 'https://a.test', '/', time.now())
  time.advance(11 * MINUTE)
  issueLoginLink(dataDir, 'https://a.test', '/', time.now())
  expect(readFileSync(join(dataDir, 'login-links'), 'utf8').trim().split('\n').length).toBe(1)
})

test('a session cookie is random, only its hash is stored, and it verifies', async () => {
  const { ctx, dataDir, store } = rig()
  const sessions = createSessions(ctx.kv, dataDir)
  const first = await sessions.create()
  const second = await sessions.create()
  expect(first).not.toBe(second)
  expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(JSON.stringify([...store])).not.toContain(first)
  expect((await sessions.verify(first))?.id).toHaveLength(64)
  expect(await sessions.verify('x'.repeat(43))).toBeUndefined()
  expect(await sessions.verify('')).toBeUndefined()
  expect(await sessions.verify('not a cookie')).toBeUndefined()
})

test('a session is refused after 30 days without use and sliding touches keep it alive', async () => {
  const { ctx, dataDir } = rig()
  const time = clock()
  const sessions = createSessions(ctx.kv, dataDir, time.now)
  const idle = await sessions.create()
  const active = await sessions.create()
  for (let day = 0; day < 40; day += 10) {
    time.advance(10 * DAY)
    const session = await sessions.verify(active)
    expect(session).toBeDefined()
    if (session !== undefined) expect(await sessions.touch(session)).toBe(true)
  }
  expect(await sessions.verify(idle)).toBeUndefined()
  expect(await sessions.verify(active)).toBeDefined()
})

test('touch writes at most once a minute', async () => {
  const { ctx, dataDir } = rig()
  const time = clock()
  const sessions = createSessions(ctx.kv, dataDir, time.now)
  const cookie = await sessions.create()
  const session = await sessions.verify(cookie)
  if (session === undefined) throw new Error('no session')
  time.advance(10_000)
  expect(await sessions.touch(session)).toBe(false)
  time.advance(61_000)
  expect(await sessions.touch(session)).toBe(true)
})

test('revokeAll removes every session and tells the listeners', async () => {
  const { ctx, dataDir } = rig()
  const sessions = createSessions(ctx.kv, dataDir)
  let told = 0
  sessions.onRevoked(() => told++)
  const one = await sessions.create()
  const two = await sessions.create()
  await sessions.revokeAll()
  expect(await sessions.verify(one)).toBeUndefined()
  expect(await sessions.verify(two)).toBeUndefined()
  expect(told).toBe(1)
})

test('revoking one session leaves the others', async () => {
  const { ctx, dataDir } = rig()
  const sessions = createSessions(ctx.kv, dataDir)
  const one = await sessions.create()
  const two = await sessions.create()
  const first = await sessions.verify(one)
  if (first === undefined) throw new Error('no session')
  await sessions.revoke(first)
  expect(await sessions.verify(one)).toBeUndefined()
  expect(await sessions.verify(two)).toBeDefined()
})

test('a new password signs out every session even from another process', async () => {
  const { ctx, dataDir } = rig()
  const sessions = createSessions(ctx.kv, dataDir)
  const cookie = await sessions.create()
  await setPassword(dataDir, 'brand new password')
  expect(await sessions.verify(cookie)).toBeUndefined()
  const fresh = await sessions.create()
  expect(await sessions.verify(fresh)).toBeDefined()
})

test('a damaged session record is refused', async () => {
  const { ctx, dataDir, store } = rig()
  const sessions = createSessions(ctx.kv, dataDir)
  const cookie = await sessions.create()
  for (const key of store.keys()) store.set(key, { garbage: true })
  expect(await sessions.verify(cookie)).toBeUndefined()
})

test('cookie flags are exact and Secure is dropped only for loopback http origins', () => {
  const value = 'abc'
  expect(sessionCookie(value, { publicOrigin: 'https://panel.example.test', basePath: '/' })).toBe(
    'scherff_web=abc; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000',
  )
  expect(sessionCookie(value, { publicOrigin: 'http://127.0.0.1', basePath: '/' })).toBe('scherff_web=abc; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000')
  expect(sessionCookie(value, { publicOrigin: 'http://localhost:8080', basePath: '/p/' })).toBe(
    'scherff_web=abc; HttpOnly; SameSite=Strict; Path=/p/; Max-Age=2592000',
  )
  expect(sessionCookie(value, { publicOrigin: 'http://127.0.0.1:7788', basePath: '/' })).not.toContain('Secure')
  expect(sessionCookie(value, { publicOrigin: 'http://example.test', basePath: '/' })).toContain('Secure')
  expect(sessionCookie(value, { publicOrigin: 'http://127.0.0.1.evil.test', basePath: '/' })).toContain('Secure')
  expect(sessionCookie(value, { publicOrigin: 'http://[::1]', basePath: '/' })).toContain('Secure')
})

test('an emptied cookie header expires the cookie with the same flags', () => {
  expect(sessionCookie('', { publicOrigin: 'https://a.test', basePath: '/' }, 0)).toBe('scherff_web=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0')
})

test('writes to the login links file keep other lines intact', () => {
  const { dataDir } = rig()
  writeFileSync(join(dataDir, 'login-links'), `${'a'.repeat(64)} 99999999999999\n`, { mode: 0o600 })
  issueLoginLink(dataDir, 'https://a.test', '/')
  expect(readFileSync(join(dataDir, 'login-links'), 'utf8')).toContain(`${'a'.repeat(64)} 99999999999999`)
})
