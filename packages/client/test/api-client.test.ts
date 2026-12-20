import { expect, test } from 'bun:test'
import { READ_TICK_API } from '../src/api/version'
import { ApiFailure, createApiClient } from '../src/api-client'
import { bootPayload, fakeApi } from './support'

function client(): { api: ReturnType<typeof createApiClient>; fake: ReturnType<typeof fakeApi> } {
  const fake = fakeApi('/app/')
  return { api: createApiClient({ fetch: fake.fetch, base: '/app/' }), fake }
}

test('boot is a GET under the base path and returns the snapshot', async () => {
  const { api, fake } = client()
  const payload = bootPayload({ seq: 3 })
  fake.on('GET', 'boot', () => ({ body: payload }))
  expect((await api.boot()).seq).toBe(3)
  expect(fake.calls[0]).toEqual({ method: 'GET', path: 'boot', body: undefined })
})

test('a 401 becomes an ApiFailure with the status', async () => {
  const { api, fake } = client()
  fake.on('GET', 'boot', () => ({ status: 401, body: { code: 'unauthorized' } }))
  const error = await api.boot().then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(ApiFailure)
  expect((error as ApiFailure).status).toBe(401)
})

test('a 401 on any call is reported once per failure and still thrown', async () => {
  const fake = fakeApi('/app/')
  const seen: number[] = []
  const api = createApiClient({
    fetch: fake.fetch,
    base: '/app/',
    onUnauthorized: () => {
      seen.push(1)
    },
  })
  fake.on('GET', 'prefs', () => ({ status: 401, body: { code: 'unauthorized' } }))
  fake.on('POST', 'intent', () => ({ status: 401, body: { code: 'unauthorized' } }))
  expect(
    await api.prefs().then(
      () => 'ok',
      (e: unknown) => (e as ApiFailure).status,
    ),
  ).toBe(401)
  expect(
    await api.intent({ type: 'invokeAction', actionId: 'A' }).then(
      () => 'ok',
      (e: unknown) => (e as ApiFailure).status,
    ),
  ).toBe(401)
  expect(seen).toEqual([1, 1])
})

test('messages page with before and limit', async () => {
  const { api, fake } = client()
  fake.on('GET', 'messages?conversation=C&before=B&limit=20', () => ({ body: { messages: [] } }))
  expect(await api.messages('C', 'B', 20)).toEqual([])
})

test('intent returns the result body even for action_stale (404)', async () => {
  const { api, fake } = client()
  fake.on('POST', 'intent', () => ({ status: 404, body: { ok: false, code: 'action_stale' } }))
  expect(await api.intent({ type: 'invokeAction', actionId: 'A' })).toEqual({ ok: false, code: 'action_stale' })
})

test('prefs, folders and logout go to their routes with JSON bodies', async () => {
  const { api, fake } = client()
  fake.on('POST', 'prefs', () => ({ body: { liveOnly: true, liveOnlyFolders: {}, pinned: [] } }))
  fake.on('POST', 'folders/create', () => ({ body: { folder: { id: 'f', name: 'x', parentId: null } } }))
  fake.on('POST', 'folders/arrange', () => ({ body: {} }))
  fake.on('POST', 'logout', () => ({ body: {} }))
  fake.on('POST', 'logout-all', () => ({ body: {} }))
  expect((await api.setPrefs({ liveOnly: true })).liveOnly).toBe(true)
  expect((await api.createFolder({ name: 'x', parentId: null })).id).toBe('f')
  await api.arrangeFolders({ placements: [{ conversationId: 'C', folderId: 'f', order: 1 }], folders: [{ id: 'f', order: 0 }] })
  await api.logout()
  await api.logoutAll()
  expect(fake.calls.map((c) => c.path)).toEqual(['prefs', 'folders/create', 'folders/arrange', 'logout', 'logout-all'])
  expect(fake.calls[0]?.body).toEqual({ liveOnly: true })
})

test('an upload is multipart to files, and a 413 becomes a refusal with its params', async () => {
  const seen: { url: string; method: string | undefined; form: FormData | undefined }[] = []
  const answers = [Response.json({ ok: true }), Response.json({ code: 'file_too_large', params: { max: 5 } }, { status: 413 })]
  const fetcher = ((url: string, init?: RequestInit) => {
    seen.push({ url, method: init?.method, form: init?.body instanceof FormData ? init.body : undefined })
    return Promise.resolve(answers.shift() ?? Response.error())
  }) as unknown as typeof fetch
  const api = createApiClient({ fetch: fetcher, base: '/app/' })
  const file = new File(['abc'], 'a.png', { type: 'image/png' })
  expect(await api.upload('01H00000000000000000000001', file, 'cap', true)).toEqual({ ok: true })
  expect(await api.upload('01H00000000000000000000001', file, undefined, false)).toEqual({ ok: false, code: 'file_too_large', params: { max: 5 } })
  expect(seen[0]?.url).toBe('/app/api/files')
  expect(seen[0]?.method).toBe('POST')
  expect(seen[0]?.form?.get('caption')).toBe('cap')
  expect(seen[0]?.form?.get('image')).toBe('true')
  expect(seen[1]?.form?.get('caption')).toBeNull()
})

test('extra headers go on every request and a form builder replaces the default upload body', async () => {
  const seen: (RequestInit['headers'] | undefined)[] = []
  const answer = (): Response => Response.json({ ok: true })
  const fetcher = ((_: unknown, init?: RequestInit) => {
    seen.push(init?.headers)
    return Promise.resolve(answer())
  }) as typeof fetch
  const built: string[] = []
  const api = createApiClient({
    fetch: fetcher,
    base: '/app/',
    headers: () => ({ authorization: 'Bearer test' }),
    form: (fields) => {
      built.push(fields.conversation)
      return new FormData()
    },
  })
  await api.prefs().catch(() => undefined)
  await api.intent({ type: 'invokeAction', actionId: 'A' })
  await api.upload('C', new File(['x'], 'a.txt'), undefined, false)
  expect(seen).toEqual([
    { authorization: 'Bearer test', 'x-scherff-api': String(READ_TICK_API) },
    { authorization: 'Bearer test', 'x-scherff-api': String(READ_TICK_API), 'content-type': 'application/json' },
    { authorization: 'Bearer test' },
  ])
  expect(built).toEqual(['C'])
})

test('a fetch that cannot reach the network becomes an ApiFailure with status 0', async () => {
  const fetcher = Object.assign(() => Promise.reject(new TypeError('network down')), { preconnect: () => undefined }) as typeof fetch
  const api = createApiClient({ fetch: fetcher, base: '/app/' })
  for (const call of [
    () => api.boot(),
    () => api.intent({ type: 'invokeAction', actionId: 'A' }),
    () => api.upload('C', new File(['x'], 'a.txt'), undefined, false),
  ]) {
    const error = await call().then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(ApiFailure)
    expect([(error as ApiFailure).status, (error as ApiFailure).code]).toEqual([0, 'network'])
  }
})

test('a 401 that does not come from the hub is a failure but not a lost login', async () => {
  const fake = fakeApi('/app/')
  const unauthorized: number[] = []
  fake.on('GET', 'prefs', () => ({ status: 401, body: {} }))
  const api = createApiClient({ fetch: fake.fetch, base: '/app/', onUnauthorized: () => unauthorized.push(1) })
  const error = await api.prefs().catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(ApiFailure)
  expect((error as ApiFailure).unauthorized).toBe(false)
  expect(unauthorized).toEqual([])
})

test('an answer that is not JSON becomes an API failure', async () => {
  const answer = (status: number) =>
    createApiClient({ fetch: (() => Promise.resolve(new Response('<html>', { status }))) as unknown as typeof fetch, base: '/app/' })
  const request = { type: 'userMessage' as const, conversationId: 'c', text: 'hi' }
  const portal = await answer(200)
    .intent(request)
    .catch((caught: unknown) => caught)
  const missing = await answer(404)
    .intent(request)
    .catch((caught: unknown) => caught)
  expect(portal).toMatchObject({ status: 0, code: 'network' })
  expect(missing).toMatchObject({ status: 404, code: 'unknown' })
  expect(missing).toBeInstanceOf(ApiFailure)
})

test('every request declares the api version in a header, with and without custom headers', async () => {
  const seen: Record<string, string>[] = []
  const record = (init: RequestInit | undefined): void => {
    seen.push(Object.fromEntries(new Headers(init?.headers).entries()))
  }
  const recorder = ((_url: unknown, init?: RequestInit) => {
    record(init)
    return Promise.resolve(Response.json({ messages: [] }))
  }) as typeof fetch
  const api = createApiClient({
    fetch: recorder,
    base: '/app/',
  })
  const bearer = createApiClient({
    fetch: recorder,
    base: '/app/',
    headers: () => ({ authorization: 'Bearer x' }),
  })
  await api.messages('c')
  await bearer.messages('c')
  await api.intent({ type: 'invokeAction', actionId: 'A' }).catch(() => undefined)
  expect(seen.map((h) => h['x-scherff-api'])).toEqual([String(READ_TICK_API), String(READ_TICK_API), String(READ_TICK_API)])
  expect(seen[1]?.authorization).toBe('Bearer x')
})

const audio = { name: 'v.webm', type: 'audio/webm', durationMs: 2000, blob: new Blob(['abc'], { type: 'audio/webm' }) }

test('voice calls hit the voice routes with JSON bodies', async () => {
  const { api, fake } = client()
  const view = { servers: [], language: 'auto', prompt: '' }
  fake.on('GET', 'voice/status', () => ({ body: { enabled: true } }))
  fake.on('GET', 'voice/config', () => ({ body: view }))
  fake.on('POST', 'voice/servers/remove', () => ({ body: view }))
  fake.on('POST', 'voice/config', () => ({ body: view }))
  fake.on('POST', 'voice/servers/test', () => ({ body: { text: 'x', server: 's1', fallback: false, ms: 5 } }))
  expect(await api.voiceStatus()).toEqual({ enabled: true })
  expect(await api.voiceConfig()).toEqual(view)
  await api.removeVoiceServer('s1')
  await api.patchVoiceConfig({ language: 'tr' })
  await api.testVoiceServer('s1')
  expect(fake.calls.map((c) => [c.method, c.path, c.body])).toEqual([
    ['GET', 'voice/status', undefined],
    ['GET', 'voice/config', undefined],
    ['POST', 'voice/servers/remove', { id: 's1' }],
    ['POST', 'voice/config', { language: 'tr' }],
    ['POST', 'voice/servers/test', { id: 's1' }],
  ])
})

test('transcribe posts the file field and a failure carries the hub code', async () => {
  const seen: { url: string; form: FormData | undefined }[] = []
  const answers = [
    Response.json({ text: 'hello', server: 's1', fallback: false, ms: 5 }),
    Response.json({ code: 'voice_failed' }, { status: 502 }),
    new Response('', { status: 413 }),
  ]
  const fetcher = ((url: string, init?: RequestInit) => {
    seen.push({ url, form: init?.body instanceof FormData ? init.body : undefined })
    return Promise.resolve(answers.shift() ?? Response.error())
  }) as unknown as typeof fetch
  const api = createApiClient({ fetch: fetcher, base: '/app/' })
  expect(await api.transcribe(audio)).toEqual({ text: 'hello', server: 's1', fallback: false, ms: 5 })
  expect(seen[0]?.url).toBe('/app/api/voice/transcribe')
  expect((seen[0]?.form?.get('file') as File).name).toBe('v.webm')
  const codes: unknown[] = []
  for (let i = 0; i < 2; i++) codes.push(await api.transcribe(audio).catch((e: unknown) => [(e as ApiFailure).status, (e as ApiFailure).code]))
  expect(codes).toEqual([
    [502, 'voice_failed'],
    [413, 'file_too_large'],
  ])
})

test('a custom audio form builder replaces the default', async () => {
  const fetcher = (() => Promise.resolve(Response.json({ text: 'ok', server: 's1', fallback: false, ms: 5 }))) as unknown as typeof fetch
  const built: string[] = []
  const api = createApiClient({
    fetch: fetcher,
    base: '/app/',
    audioForm: (a) => {
      built.push(a.name)
      return new FormData()
    },
  })
  await api.transcribe({ name: 'm.m4a', type: 'audio/mp4', durationMs: 1500, uri: 'file:///x' })
  expect(built).toEqual(['m.m4a'])
})
