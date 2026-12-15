import { afterEach, expect, test } from 'bun:test'
import { ORIGIN } from './api-support'
import { call, codeOf, everythingStored, newCode, pairBody, pairDevice, postPair, sites, upSite } from './pair-support'
import { issueLoginLink } from '../src/server/auth/login-links'
import { issuePairLink } from '../src/server/auth/pair-routes'
import { cleanRigs, ulid } from '@scherff/sdk/testing'

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

test('a pair code yields a token, a device and the api version, and the link keeps the code after the hash', async () => {
  const up = await upSite()
  const issued = issuePairLink(up.dataDir, 'https://hub.example.test', '/p/', 5_000)
  expect(issued.link).toMatch(/^https:\/\/hub\.example\.test\/p\/pair#c=[A-Za-z0-9_-]{43}$/)
  expect(issued.expiresAt).toBe(5_000 + 10 * 60_000)
  const response = await postPair(up, pairBody(newCode(up)))
  expect(response.status).toBe(200)
  expect(response.headers.get('set-cookie')).toBeNull()
  expect(response.headers.get('cache-control')).toBe('no-store')
  const body = (await response.json()) as { token: string; device: Record<string, unknown>; apiVersion: number }
  expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(body.apiVersion).toBe(1)
  expect(body.device).toMatchObject({ name: 'Phone', platform: 'android', appVersion: '1.0.0', current: true })
  expect(String(body.device.id)).toMatch(/^[0-9a-f]{64}$/)
})

test('a paired device reaches boot, intent, files and download with the token alone and never receives a cookie', async () => {
  const up = await upSite()
  const { bearer } = await pairDevice(up)
  const boot = await call(up, '/api/boot', { bearer })
  expect(boot.status).toBe(200)
  expect(boot.headers.get('set-cookie')).toBeNull()
  expect(((await boot.json()) as { apiVersion: number }).apiVersion).toBe(1)
  const intent = await call(
    up,
    '/api/intent',
    { bearer },
    { method: 'POST', body: JSON.stringify({ type: 'readMark', conversationId: ulid(1), messageId: ulid(2) }) },
  )
  expect(intent.status).toBe(200)
  expect(intent.headers.get('set-cookie')).toBeNull()
  expect(up.core.sent).toHaveLength(1)
  const form = new FormData()
  form.set('conversation', ulid(1))
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'a.bin'))
  const upload = await fetch(`${up.site.base}/api/files`, { method: 'POST', headers: bearer, body: form })
  expect(upload.status).toBe(200)
  up.core.files.set(ulid(7), { name: 'a.bin', mime: 'application/octet-stream', bytes: new Uint8Array([9]) })
  const download = await call(up, `/api/files/${ulid(7)}`, { bearer })
  expect(download.status).toBe(200)
  expect(download.headers.get('set-cookie')).toBeNull()
})

test('a code works once, an expired one and one given twice fail with the same answer', async () => {
  const up = await upSite()
  const code = newCode(up)
  expect((await postPair(up, pairBody(code))).status).toBe(200)
  const again = await postPair(up, pairBody(code))
  expect(again.status).toBe(401)
  expect(await again.json()).toEqual({ code: 'pair_invalid' })
  const expired = await postPair(up, pairBody(newCode(up, Date.now() - 11 * 60_000)))
  expect(expired.status).toBe(401)
  expect(await expired.json()).toEqual({ code: 'pair_invalid' })
  const unknown = await postPair(up, pairBody('A'.repeat(43)))
  expect(await unknown.json()).toEqual({ code: 'pair_invalid' })
})

test('a login link is no pair code and a pair code is no login token', async () => {
  const up = await upSite()
  const loginToken = new URL(issueLoginLink(up.dataDir, ORIGIN, '/')).searchParams.get('t') ?? ''
  expect((await postPair(up, pairBody(loginToken))).status).toBe(401)
  const code = codeOf(issuePairLink(up.dataDir, ORIGIN, '/').link)
  const login = await fetch(`${up.site.base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
    body: new URLSearchParams({ t: code }).toString(),
  })
  expect(login.status).toBe(401)
  expect(login.headers.get('set-cookie')).toBeNull()
  expect((await postPair(up, pairBody(code))).status).toBe(200)
  expect((await postPair(up, pairBody(loginToken))).status).toBe(401)
})

test('pair validates the body, its size, its type and its origin', async () => {
  const up = await upSite()
  const code = newCode(up)
  expect((await postPair(up, { ...pairBody(code), platform: 'ios' })).status).toBe(400)
  expect((await postPair(up, { ...pairBody(code), name: '' })).status).toBe(400)
  expect((await postPair(up, { ...pairBody(code), name: 'n'.repeat(61) })).status).toBe(400)
  expect((await postPair(up, { ...pairBody(code), appVersion: 'v'.repeat(33) })).status).toBe(400)
  expect((await postPair(up, 'not json')).status).toBe(400)
  const large = await postPair(up, JSON.stringify({ ...pairBody(code), name: 'n'.repeat(5000) }))
  expect(large.status).toBe(413)
  expect(await large.json()).toEqual({ code: 'too_large' })
  const text = await fetch(`${up.site.base}/pair`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
  expect(text.status).toBe(415)
  expect(await text.json()).toEqual({ code: 'unsupported_media_type' })
  const foreign = await postPair(up, pairBody(code), { origin: 'https://evil.example.test' })
  expect(foreign.status).toBe(403)
  expect((await postPair(up, pairBody(code), { origin: ORIGIN })).status).toBe(200)
  const get = await fetch(`${up.site.base}/pair`, { method: 'PUT' })
  expect(get.status).toBe(405)
})

test('pair is limited by its own counter with Retry-After and a good pairing is not counted', async () => {
  const up = await upSite()
  for (let i = 0; i < 10; i++) expect((await postPair(up, pairBody('A'.repeat(43)))).status).toBe(401)
  const blocked = await postPair(up, pairBody(newCode(up)))
  expect(blocked.status).toBe(429)
  expect(await blocked.json()).toEqual({ code: 'too_many_attempts' })
  const wait = Number(blocked.headers.get('retry-after'))
  expect(wait).toBeGreaterThan(0)
  expect(wait).toBeLessThanOrEqual(15 * 60)
})

test('a good pairing releases its attempt so ten pairings in a row still work', async () => {
  const up = await upSite()
  for (let i = 0; i < 12; i++) expect((await postPair(up, pairBody(newCode(up)))).status).toBe(200)
})

test('a full login limit does not stop pairing', async () => {
  const up = await upSite()
  for (let i = 0; i < 5; i++) {
    const failed = await fetch(`${up.site.base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
      body: 'password=wrong',
    })
    expect(failed.status).toBe(401)
  }
  const blocked = await fetch(`${up.site.base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
    body: 'password=wrong',
  })
  expect(blocked.status).toBe(429)
  expect((await postPair(up, pairBody(newCode(up)))).status).toBe(200)
})

test('an invalid bearer never falls back to a valid cookie', async () => {
  const up = await upSite()
  const bad = { authorization: `Bearer ${'A'.repeat(43)}` }
  expect((await call(up, '/api/boot', { cookie: up.cookie })).status).toBe(200)
  expect((await call(up, '/api/boot', { cookie: up.cookie, bearer: bad })).status).toBe(401)
  expect((await call(up, '/api/intent', { cookie: up.cookie, bearer: bad }, { method: 'POST' })).status).toBe(401)
  expect((await call(up, '/api/boot', { cookie: up.cookie, bearer: { authorization: 'Basic abc' } })).status).toBe(401)
  expect((await call(up, '/api/boot', { cookie: up.cookie, bearer: { authorization: 'Bearer' } })).status).toBe(401)
  const upgrade = await call(up, '/ws', { cookie: up.cookie, bearer: bad }, { headers: { upgrade: 'websocket', connection: 'upgrade', origin: ORIGIN } })
  expect(upgrade.status).toBe(401)
})

test('a bearer with a foreign origin is refused and one without an origin or with the right one passes', async () => {
  const up = await upSite()
  const { bearer } = await pairDevice(up)
  const body = JSON.stringify({ type: 'readMark', conversationId: ulid(1), messageId: ulid(2) })
  const send = (headers: Record<string, string>) => call(up, '/api/intent', { bearer }, { method: 'POST', body, headers })
  expect((await send({ origin: 'https://evil.example.test' })).status).toBe(403)
  expect((await send({ origin: 'null' })).status).toBe(403)
  expect((await send({ origin: ORIGIN })).status).toBe(200)
  expect((await send({})).status).toBe(200)
  const wrongType = await call(up, '/api/intent', { bearer }, { method: 'POST', headers: { 'content-type': 'text/plain' } })
  expect(wrongType.status).toBe(415)
})

test('a cookie write without an origin is still refused and a cookie write with the right one passes', async () => {
  const up = await upSite()
  const body = JSON.stringify({ type: 'readMark', conversationId: ulid(1), messageId: ulid(2) })
  const bare = await fetch(`${up.site.base}/api/intent`, { method: 'POST', headers: { cookie: up.cookie, 'content-type': 'application/json' }, body })
  expect(bare.status).toBe(403)
  expect((await call(up, '/api/intent', { cookie: up.cookie }, { method: 'POST', body })).status).toBe(200)
})

test('a token in the query string is never accepted', async () => {
  const up = await upSite()
  const { token } = await pairDevice(up)
  for (const name of ['token', 'access_token', 'authorization', 't']) {
    expect((await fetch(`${up.site.base}/api/boot?${name}=${token}`)).status).toBe(401)
  }
  expect((await fetch(`${up.site.base}/api/boot`, { headers: { cookie: `scherff_web=${token}` } })).status).toBe(401)
})

test('no plain token or code reaches the key-value store, the data files or the logs', async () => {
  const up = await upSite()
  const code = newCode(up)
  const response = await postPair(up, pairBody(code))
  const { token } = (await response.json()) as { token: string }
  await call(up, '/api/boot', { bearer: { authorization: `Bearer ${token}` } })
  await postPair(up, pairBody(code))
  const stored = await everythingStored(up)
  expect(stored).not.toContain(token)
  expect(stored).not.toContain(code)
  expect(stored).toContain('device:')
})

test('a desktop pair request is accepted and answers with the desktop platform', async () => {
  const up = await upSite()
  const response = await postPair(up, { ...pairBody(newCode(up), 'Mac'), platform: 'desktop' })
  expect(response.status).toBe(200)
  const body = (await response.json()) as { token: string; device: Record<string, unknown> }
  expect(body.device).toMatchObject({ name: 'Mac', platform: 'desktop', current: true })
  const boot = await call(up, '/api/boot', { bearer: { authorization: `Bearer ${body.token}` } })
  expect(boot.status).toBe(200)
  expect((await postPair(up, { ...pairBody(newCode(up)), platform: 'plan9' })).status).toBe(400)
})
