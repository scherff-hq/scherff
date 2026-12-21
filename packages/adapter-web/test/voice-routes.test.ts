import { afterEach, expect, test } from 'bun:test'
import { VOICE_MAX_BYTES, voiceConfigViewSchema, voiceResultSchema } from '@scherff/client/schemas'
import { ORIGIN, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, fakeCore } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

interface Hit {
  url: string
  auth: string | null
  size: number
}

function stub(answer: (url: string) => Response) {
  const hits: Hit[] = []
  const fetcher = ((input: string, init: RequestInit) => {
    if (input.endsWith('/health')) return Promise.resolve(new Response('', { status: 200 }))
    const form = init.body as FormData
    const file = form.get('file') as File
    hits.push({ url: input, auth: new Headers(init.headers).get('authorization'), size: file.size })
    return Promise.resolve(answer(input))
  }) as unknown as typeof fetch
  return { hits, fetcher }
}

async function up(fetcher: typeof fetch) {
  const core = fakeCore()
  const site = await startSite(core, {}, { voiceFetch: fetcher })
  sites.push(site)
  return { site, cookie: await signedIn(site.base, core.rigged) }
}

function get(site: Site, path: string, cookie: string) {
  return fetch(`${site.base}${path}`, { headers: { cookie } })
}

function post(site: Site, path: string, cookie: string, body: unknown) {
  return fetch(`${site.base}${path}`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function upload(site: Site, cookie: string, bytes: number) {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'audio/webm' }), 'clip.webm')
  return fetch(`${site.base}/api/voice/transcribe`, { method: 'POST', headers: { cookie, origin: ORIGIN }, body: form })
}

const ok = () => Response.json({ text: 'hello' })

async function addServer(site: Site, cookie: string, label: string, apiKey?: string): Promise<string> {
  const view = voiceConfigViewSchema.parse(
    await (
      await post(site, '/api/voice/servers/add', cookie, { label, url: `https://${label}.example.test`, ...(apiKey === undefined ? {} : { apiKey }) })
    ).json(),
  )
  return view.servers.find((s) => s.label === label)?.id ?? ''
}

test('status is off without servers and on after adding one', async () => {
  const { site, cookie } = await up(stub(ok).fetcher)
  expect(await (await get(site, '/api/voice/status', cookie)).json()).toEqual({ enabled: false })
  await addServer(site, cookie, 'one')
  expect(await (await get(site, '/api/voice/status', cookie)).json()).toEqual({ enabled: true })
})

test('voice routes need a signed-in session', async () => {
  const { site } = await up(stub(ok).fetcher)
  expect((await fetch(`${site.base}/api/voice/status`)).status).not.toBe(200)
})

test('transcribe without servers answers voice_off', async () => {
  const { site, cookie } = await up(stub(ok).fetcher)
  const response = await upload(site, cookie, 1000)
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ code: 'voice_off' })
})

test('transcribe relays the file and returns the result', async () => {
  const s = stub(ok)
  const { site, cookie } = await up(s.fetcher)
  await addServer(site, cookie, 'one')
  const response = await upload(site, cookie, 1000)
  expect(response.status).toBe(200)
  expect(voiceResultSchema.parse(await response.json())).toMatchObject({ text: 'hello', server: 'one', fallback: false })
  expect(s.hits.map((h) => h.size)).toEqual([1000])
})

test('transcribe over 10 MB answers 413', async () => {
  const s = stub(ok)
  const { site, cookie } = await up(s.fetcher)
  await addServer(site, cookie, 'one')
  const response = await upload(site, cookie, VOICE_MAX_BYTES + 1)
  expect(response.status).toBe(413)
  expect(await response.json()).toMatchObject({ code: 'file_too_large' })
  expect(s.hits).toEqual([])
})

test('transcribe maps rejected and failed servers', async () => {
  const rejected = await up(stub(() => new Response('no', { status: 401 })).fetcher)
  await addServer(rejected.site, rejected.cookie, 'one')
  const first = await upload(rejected.site, rejected.cookie, 1000)
  expect(first.status).toBe(422)
  expect(await first.json()).toEqual({ code: 'voice_rejected' })
  const failed = await up(stub(() => new Response('bad', { status: 500 })).fetcher)
  await addServer(failed.site, failed.cookie, 'one')
  const second = await upload(failed.site, failed.cookie, 1000)
  expect(second.status).toBe(424)
  expect(await second.json()).toEqual({ code: 'voice_failed' })
})

test('config response has no apiKey', async () => {
  const { site, cookie } = await up(stub(ok).fetcher)
  const added = await post(site, '/api/voice/servers/add', cookie, { label: 'one', url: 'https://one.example.test', apiKey: 'secret-abcd1234' })
  const texts = [await added.text(), await (await get(site, '/api/voice/config', cookie)).text()]
  for (const text of texts) {
    expect(text).not.toContain('apiKey')
    expect(text).not.toContain('secret')
    expect(text).toContain('••••1234')
  }
})

test('config patch and server removal', async () => {
  const { site, cookie } = await up(stub(ok).fetcher)
  const one = await addServer(site, cookie, 'one')
  const two = await addServer(site, cookie, 'two')
  const patched = voiceConfigViewSchema.parse(await (await post(site, '/api/voice/config', cookie, { language: 'tr', order: [two, one] })).json())
  expect(patched.language).toBe('tr')
  expect(patched.servers.map((s) => s.label)).toEqual(['two', 'one'])
  const removed = voiceConfigViewSchema.parse(await (await post(site, '/api/voice/servers/remove', cookie, { id: two })).json())
  expect(removed.servers.map((s) => s.label)).toEqual(['one'])
  expect((await post(site, '/api/voice/servers/add', cookie, { label: '', url: 'nope' })).status).toBe(400)
})

test('test hits only that server with a one second silent wav', async () => {
  const s = stub(ok)
  const { site, cookie } = await up(s.fetcher)
  await addServer(site, cookie, 'one')
  const two = await addServer(site, cookie, 'two', 'secret-abcd1234')
  const response = await post(site, '/api/voice/servers/test', cookie, { id: two })
  expect(response.status).toBe(200)
  expect(voiceResultSchema.parse(await response.json()).server).toBe('two')
  expect(s.hits).toHaveLength(1)
  expect(s.hits[0]?.url).toContain('two.example.test')
  expect(s.hits[0]?.auth).toBe('Bearer secret-abcd1234')
  expect(s.hits[0]?.size).toBe(44 + 32000)
})

test('test maps errors and unknown ids', async () => {
  const { site, cookie } = await up(stub(() => new Response('bad', { status: 500 })).fetcher)
  const one = await addServer(site, cookie, 'one')
  expect((await post(site, '/api/voice/servers/test', cookie, { id: one })).status).toBe(424)
  expect((await post(site, '/api/voice/servers/test', cookie, { id: 'missing' })).status).toBe(404)
})
