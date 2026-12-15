import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import type { Adapter } from '@scherff/sdk'
import { LOGIN_LINK_COMMAND, tr } from '@scherff/client'
import { runCli } from '../src/cli'
import { createAdapter } from '../src/index'
import type { AdapterTuning } from '../src/index'
import { issueLoginLink } from '../src/server/auth/login-links'
import { setPassword } from '../src/server/auth/password'
import { listening } from './support'
import { cleanRigs, rig } from '@scherff/sdk/testing'
import type { Rig } from '@scherff/sdk/testing'

const running: Adapter[] = []

afterEach(async () => {
  for (const adapter of running.splice(0)) await adapter.stop()
  cleanRigs()
})

const PASSWORD = 'correct horse battery'

interface Up {
  rigged: Rig
  base: string
  origin: string
}

async function up(extra: Record<string, unknown> = {}, rigged: Rig = rig(), tuning: AdapterTuning = {}): Promise<Up> {
  const origin = typeof extra.publicOrigin === 'string' ? extra.publicOrigin : 'http://127.0.0.1'
  const adapter = createAdapter({ publicOrigin: origin, port: 0, otaAdminPort: 0, ...extra }, tuning)
  running.push(adapter)
  await setPassword(rigged.dataDir, PASSWORD)
  await adapter.start(rigged.ctx)
  const { hostname, port } = listening(rigged)
  return { rigged, base: `http://${hostname}:${String(port)}`, origin }
}

function form(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString()
}

function postLogin(site: Up, fields: Record<string, string>, headers: Record<string, string> = {}, path = '/login'): Promise<Response> {
  return fetch(`${site.base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: site.origin, ...headers },
    body: form(fields),
  })
}

async function signIn(site: Up, path = '/login'): Promise<string> {
  const response = await postLogin(site, { password: PASSWORD }, {}, path)
  expect(response.status).toBe(303)
  return (response.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
}

function api(site: Up, path: string, cookie: string | undefined, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json', origin: site.origin }
  if (cookie !== undefined) headers.cookie = cookie
  return fetch(`${site.base}${path}`, {
    method: 'POST',
    body: '{}',
    redirect: 'manual',
    ...init,
    headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
  })
}

test('anonymous api calls are 401, the panel page redirects to the login page, public assets stay public', async () => {
  const site = await up()
  const api401 = await fetch(`${site.base}/api/boot`)
  expect(api401.status).toBe(401)
  expect(await api401.json()).toEqual({ code: 'unauthorized' })
  const page = await fetch(`${site.base}/`, { redirect: 'manual' })
  expect(page.status).toBe(303)
  expect(page.headers.get('location')).toBe('/login')
  const cookie = await signIn(site)
  const index = await fetch(`${site.base}/`, { headers: { cookie } })
  expect(index.status).toBe(200)
  const names = [...(await index.text()).matchAll(/(?:src|href)="\.?\/?([^"]+\.(?:js|css))"/g)].map((m) => m[1] ?? '')
  for (const name of names) expect((await fetch(`${site.base}/${name}`)).status).toBe(200)
})

test('the login page keeps the referrer same-origin so the form post carries a real Origin', async () => {
  const site = await up()
  const response = await fetch(`${site.base}/login`)
  expect(response.status).toBe(200)
  expect(response.headers.get('referrer-policy')).toBe('same-origin')
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.get('content-security-policy')).toContain("script-src 'self'")
  const html = await response.text()
  expect(html).toContain('<form method="post" action="/login">')
  expect(html).toContain('type="password"')
  expect(html).toContain(`<code>${LOGIN_LINK_COMMAND}</code>`)
})

test('a login link page asks for one click and sets no cookie until the form is posted', async () => {
  const site = await up()
  const token = new URL(issueLoginLink(site.rigged.dataDir, site.origin, '/')).searchParams.get('t') ?? ''
  const preview = await fetch(`${site.base}/login?t=${encodeURIComponent(token)}`, { redirect: 'manual' })
  expect(preview.status).toBe(200)
  expect(preview.headers.get('set-cookie')).toBeNull()
  const html = await preview.text()
  expect(html).toContain(`name="t" value="${token}"`)
  expect(html).not.toContain('type="password"')
  expect(html).not.toContain(LOGIN_LINK_COMMAND)
  const signed = await postLogin(site, { t: token })
  expect(signed.status).toBe(303)
  expect(signed.headers.get('location')).toBe('/')
  expect(signed.headers.get('set-cookie')).toContain('scherff_web=')
})

test('the login page text follows the hub locale and escapes the token', async () => {
  const rigged = rig()
  const site = await up({}, { ...rigged, ctx: { ...rigged.ctx, locale: 'tr' } })
  const page = await (await fetch(`${site.base}/login`)).text()
  expect(page).toContain('Parola')
  expect(page).toContain(tr['login.no_password_before'])
  const hostile = await (await fetch(`${site.base}/login?t=${encodeURIComponent('"><script>x</script>')}`)).text()
  expect(hostile).not.toContain('<script>x')
})

test('a link redeems once and an expired link is refused', async () => {
  const site = await up()
  const token = new URL(issueLoginLink(site.rigged.dataDir, site.origin, '/')).searchParams.get('t') ?? ''
  expect((await postLogin(site, { t: token })).status).toBe(303)
  expect((await postLogin(site, { t: token })).status).toBe(401)
  const stale = new URL(issueLoginLink(site.rigged.dataDir, site.origin, '/', Date.now() - 11 * 60_000)).searchParams.get('t') ?? ''
  expect((await postLogin(site, { t: stale })).status).toBe(401)
})

test('a wrong password and an unknown link give the same 401 and never say which part failed', async () => {
  const site = await up()
  const wrong = await postLogin(site, { password: 'not the password' })
  const unknownLink = await postLogin(site, { t: 'x'.repeat(43) })
  const empty = await postLogin(site, {})
  expect(wrong.status).toBe(401)
  expect(unknownLink.status).toBe(401)
  expect(empty.status).toBe(401)
  const bodies = [await wrong.text(), await unknownLink.text(), await empty.text()]
  expect(new Set(bodies).size).toBe(1)
  expect(bodies[0]).not.toContain(PASSWORD)
  expect(wrong.headers.get('set-cookie')).toBeNull()
})

test('with no password set the same 401 comes back', async () => {
  const rigged = rig()
  const adapter = createAdapter({ publicOrigin: 'http://127.0.0.1', port: 0, otaAdminPort: 0 })
  running.push(adapter)
  await adapter.start(rigged.ctx)
  const { hostname, port } = listening(rigged)
  const site: Up = { rigged, base: `http://${hostname}:${String(port)}`, origin: 'http://127.0.0.1' }
  expect((await postLogin(site, { password: PASSWORD })).status).toBe(401)
})

test('the sixth attempt from one address is refused even with the right password, other addresses are not', async () => {
  const site = await up({ trustProxy: true })
  for (let i = 0; i < 5; i++) expect((await postLogin(site, { password: 'wrong password!!' }, { 'x-forwarded-for': '203.0.113.7' })).status).toBe(401)
  const blocked = await postLogin(site, { password: PASSWORD }, { 'x-forwarded-for': '203.0.113.7' })
  expect(blocked.status).toBe(429)
  expect(blocked.headers.get('set-cookie')).toBeNull()
  expect((await postLogin(site, { password: PASSWORD }, { 'x-forwarded-for': '203.0.113.8' })).status).toBe(303)
})

test('without trustProxy a spoofed X-Forwarded-For does not escape the limit', async () => {
  const site = await up()
  for (let i = 0; i < 5; i++)
    expect((await postLogin(site, { password: 'wrong password!!' }, { 'x-forwarded-for': `203.0.113.${String(i)}` })).status).toBe(401)
  expect((await postLogin(site, { password: PASSWORD }, { 'x-forwarded-for': '198.51.100.1' })).status).toBe(429)
})

test('with trustProxy only the address the proxy appended counts', async () => {
  const site = await up({ trustProxy: true })
  for (let i = 0; i < 5; i++) await postLogin(site, { password: 'wrong password!!' }, { 'x-forwarded-for': `${String(i)}.0.0.1, 203.0.113.7` })
  expect((await postLogin(site, { password: PASSWORD }, { 'x-forwarded-for': '9.9.9.9, 203.0.113.7' })).status).toBe(429)
})

test('failures from many addresses block everyone once the overall limit is spent', async () => {
  const site = await up({ trustProxy: true }, rig(), { overallLimit: 4 })
  for (let i = 0; i < 4; i++) await postLogin(site, { password: 'wrong password!!' }, { 'x-forwarded-for': `10.1.0.${String(i)}` })
  expect((await postLogin(site, { password: PASSWORD }, { 'x-forwarded-for': '203.0.113.99' })).status).toBe(429)
})

test('parallel wrong passwords from one address are verified at most five times', async () => {
  const site = await up({ trustProxy: true })
  const responses = await Promise.all(Array.from({ length: 40 }, () => postLogin(site, { password: 'wrong password!!' }, { 'x-forwarded-for': '203.0.113.7' })))
  const statuses = responses.map((response) => response.status)
  expect(statuses.filter((status) => status === 401).length).toBe(5)
  expect(statuses.filter((status) => status === 429).length).toBe(35)
})

test('parallel wrong passwords from many addresses are verified at most the overall limit', async () => {
  const site = await up({ trustProxy: true }, rig(), { overallLimit: 6 })
  const responses = await Promise.all(
    Array.from({ length: 30 }, (_, i) => postLogin(site, { password: 'wrong password!!' }, { 'x-forwarded-for': `10.2.0.${String(i)}` })),
  )
  const statuses = responses.map((response) => response.status)
  expect(statuses.filter((status) => status === 401).length).toBe(6)
  expect(statuses.filter((status) => status === 429).length).toBe(24)
})

test('a successful login does not use up the address allowance', async () => {
  const site = await up({ trustProxy: true })
  for (let i = 0; i < 8; i++) expect((await postLogin(site, { password: PASSWORD }, { 'x-forwarded-for': '203.0.113.7' })).status).toBe(303)
})

test('the session cookie flags are exact, with Secure kept for a public https origin', async () => {
  const secure = await up({ publicOrigin: 'https://panel.example.test' })
  const response = await postLogin(secure, { password: PASSWORD })
  expect(response.headers.get('set-cookie')).toMatch(/^scherff_web=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=2592000$/)
})

test('a loopback http origin drops only Secure and the cookie path follows the base path', async () => {
  const site = await up({ basePath: '/panel/' })
  const response = await postLogin(site, { password: PASSWORD }, {}, '/panel/login')
  expect(response.headers.get('location')).toBe('/panel/')
  expect(response.headers.get('set-cookie')).toMatch(/^scherff_web=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/panel\/; Max-Age=2592000$/)
})

test('a login post with a foreign, missing or null Origin is 403 and does not count as a password try', async () => {
  const site = await up()
  for (const origin of ['https://evil.test', 'null']) expect((await postLogin(site, { password: PASSWORD }, { origin })).status).toBe(403)
  const headerless = await fetch(`${site.base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({ password: PASSWORD }),
  })
  expect(headerless.status).toBe(403)
  expect(headerless.headers.get('set-cookie')).toBeNull()
  expect((await postLogin(site, { password: PASSWORD })).status).toBe(303)
})

test('the login post accepts only form encoding and a small body', async () => {
  const site = await up()
  const json = await fetch(`${site.base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: site.origin },
    body: JSON.stringify({ password: PASSWORD }),
  })
  expect(json.status).toBe(415)
  expect(await json.json()).toEqual({ code: 'unsupported_media_type' })
  const big = await postLogin(site, { password: 'x'.repeat(10_000) })
  expect(big.status).toBe(413)
})

test('every post needs the panel Origin before anything else', async () => {
  const site = await up()
  const cookie = await signIn(site)
  expect((await api(site, '/api/logout-all', cookie, { headers: { origin: 'https://evil.test' } })).status).toBe(403)
  expect((await api(site, '/api/anything', cookie, { headers: { origin: 'null' } })).status).toBe(403)
  const bare = await fetch(`${site.base}/api/anything`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
  expect(bare.status).toBe(403)
  expect((await api(site, '/api/boot', cookie)).status).not.toBe(403)
})

test('writes accept only JSON or multipart from a signed in panel', async () => {
  const site = await up()
  const cookie = await signIn(site)
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'text/html']) {
    expect((await api(site, '/api/anything', cookie, { headers: { 'content-type': type } })).status).toBe(415)
  }
  const bodiless = await fetch(`${site.base}/api/anything`, { method: 'POST', headers: { cookie, origin: site.origin } })
  expect(bodiless.status).toBe(415)
  expect((await api(site, '/api/anything', cookie, { headers: { 'content-type': 'application/json; charset=utf-8' } })).status).not.toBe(415)
  const multipart = await fetch(`${site.base}/api/anything`, { method: 'POST', headers: { cookie, origin: site.origin }, body: new FormData() })
  expect(multipart.status).not.toBe(415)
})

test('a write without a session is 401 even with a good Origin', async () => {
  const site = await up()
  expect((await api(site, '/api/anything', undefined)).status).toBe(401)
  expect((await api(site, '/api/logout-all', undefined)).status).toBe(401)
  expect((await api(site, '/logout', undefined)).status).toBe(401)
})

test('a cookie with a made up value or a similarly named cookie does not sign in', async () => {
  const site = await up()
  const cookie = await signIn(site)
  const value = cookie.split('=')[1] ?? ''
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie: `scherff_web=${'a'.repeat(43)}` } })).status).toBe(401)
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie: `other_scherff_web=${value}` } })).status).toBe(401)
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie: `a=1; scherff_web=${value}; b=2` } })).status).not.toBe(401)
})

test('a websocket upgrade from a foreign or missing Origin is 403, from the panel Origin it passes the guard', async () => {
  const site = await up()
  const cookie = await signIn(site)
  const upgrade = (origin: string | undefined): Promise<Response> =>
    fetch(`${site.base}/ws`, {
      headers: {
        cookie,
        upgrade: 'websocket',
        connection: 'Upgrade',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...(origin === undefined ? {} : { origin }),
      },
    })
  expect((await upgrade('https://evil.test')).status).toBe(403)
  expect((await upgrade(undefined)).status).toBe(403)
  expect([401, 403]).not.toContain((await upgrade(site.origin)).status)
  const anonymous = await fetch(`${site.base}/ws`, { headers: { upgrade: 'websocket', connection: 'Upgrade', origin: site.origin } })
  expect(anonymous.status).toBe(401)
})

test('a foreign Origin on a plain read is not refused', async () => {
  const site = await up()
  const cookie = await signIn(site)
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie, origin: 'https://evil.test' } })).status).not.toBe(403)
})

test('logout ends that session only, logout-all ends every session and clears the cookie', async () => {
  const site = await up()
  const one = await signIn(site)
  const two = await signIn(site)
  const out = await api(site, '/logout', one)
  expect(out.status).toBe(200)
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie: one } })).status).toBe(401)
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie: two } })).status).not.toBe(401)
  const three = await signIn(site)
  const all = await api(site, '/api/logout-all', three)
  expect(all.status).toBe(200)
  expect(all.headers.get('set-cookie')).toContain('Max-Age=0')
  for (const cookie of [two, three]) expect((await fetch(`${site.base}/api/boot`, { headers: { cookie } })).status).toBe(401)
})

test('a new password signs out every session and the old password stops working', async () => {
  const site = await up()
  const cookie = await signIn(site)
  await setPassword(site.rigged.dataDir, 'a different password')
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie } })).status).toBe(401)
  expect((await postLogin(site, { password: PASSWORD })).status).toBe(401)
  expect((await postLogin(site, { password: 'a different password' })).status).toBe(303)
})

test('scherff-web revoke signs out every running session without a restart and the password still works', async () => {
  const site = await up()
  const cookie = await signIn(site)
  const home = join(site.rigged.dataDir, '..')
  mkdirSync(join(home, 'adapters'))
  symlinkSync(site.rigged.dataDir, join(home, 'adapters', 'web'))
  const out: string[] = []
  const code = await runCli(
    ['revoke'],
    { SCHERFF_HUB_DIR: home },
    { out: (line) => out.push(line), err: (line) => out.push(line), readStdin: () => Promise.resolve('') },
  )
  expect(code).toBe(0)
  expect(out).toHaveLength(1)
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie } })).status).toBe(401)
  const again = await signIn(site)
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie: again } })).status).not.toBe(401)
})

test('a session idle for more than 30 days is refused and a session used after an hour gets a renewed cookie', async () => {
  const site = await up()
  const cookie = await signIn(site)
  const key = [...site.rigged.store.keys()].find((k) => k.startsWith('session:')) ?? ''
  const record = site.rigged.store.get(key) as { createdAt: number; lastSeen: number; generation: number }
  site.rigged.store.set(key, { ...record, lastSeen: Date.now() - 2 * 3_600_000 })
  const renewed = await fetch(`${site.base}/api/boot`, { headers: { cookie } })
  expect(renewed.headers.get('set-cookie')).toContain('Max-Age=2592000')
  expect(Date.now() - (site.rigged.store.get(key) as { lastSeen: number }).lastSeen).toBeLessThan(60_000)
  site.rigged.store.set(key, { ...record, lastSeen: Date.now() - 31 * 86_400_000 })
  expect((await fetch(`${site.base}/api/boot`, { headers: { cookie } })).status).toBe(401)
})

test('session ids never reach the logs or the stored values in clear', async () => {
  const site = await up()
  const cookie = await signIn(site)
  const value = cookie.split('=')[1] ?? ''
  expect(JSON.stringify([...site.rigged.store])).not.toContain(value)
  expect(JSON.stringify(site.rigged.logged)).not.toContain(value)
})
