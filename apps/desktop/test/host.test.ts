import { afterEach, beforeEach, expect, test } from 'bun:test'
import { clearCredentials, loadCredentials, saveCredentials } from '../src/credentials'
import { revocableFetch } from '../src/fetch'
import { desktopHost } from '../src/host'
import { bearerSocketFactory } from '../src/socket'
import type { RawMessage, RawSocket } from '../src/socket'
import { memorySecrets, memoryStore, storedText, urlOf } from './support'

const TOKEN = 't'.repeat(43)

beforeEach(() => {
  Object.assign(globalThis, { location: { origin: 'tauri://localhost' } })
})

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'location')
})

test('the token lives in the keychain only, survives a restart and bad entries read as unpaired', async () => {
  const store = memoryStore()
  const secrets = memorySecrets()
  expect(await loadCredentials(store, secrets)).toBeUndefined()
  await saveCredentials(store, secrets, { origin: 'https://hub.example.test', token: TOKEN })
  expect(await storedText(store)).not.toContain(TOKEN)
  expect(secrets.dump()).toContain(TOKEN)
  expect(await loadCredentials(store, secrets)).toEqual({ origin: 'https://hub.example.test', token: TOKEN })
  await secrets.set('device-token', 'short')
  expect(await loadCredentials(store, secrets)).toBeUndefined()
  await secrets.remove('device-token')
  expect(await loadCredentials(store, secrets)).toBeUndefined()
})

test('a token left in the store by an older install moves to the keychain and leaves the store', async () => {
  const store = memoryStore()
  const secrets = memorySecrets()
  await store.set('hub', JSON.stringify({ origin: 'https://hub.example.test', token: TOKEN }))
  expect(await loadCredentials(store, secrets)).toEqual({ origin: 'https://hub.example.test', token: TOKEN })
  expect(await store.get('hub')).toBeNull()
  expect(await storedText(store)).not.toContain(TOKEN)
  expect(await loadCredentials(store, secrets)).toEqual({ origin: 'https://hub.example.test', token: TOKEN })
  await store.set('hub', 'not json')
  await clearCredentials(store, secrets)
  expect(await store.get('hub')).toBeNull()
  expect(await loadCredentials(store, secrets)).toBeUndefined()
  expect(secrets.dump()).not.toContain(TOKEN)
})

test('the desktop host reports the desktop platform, the hub address and the bearer token', async () => {
  const store = memoryStore()
  const opened: string[] = []
  const factory = bearerSocketFactory(() => Promise.reject(new Error('unused')), TOKEN)
  const host = desktopHost({
    store,
    credentials: { origin: 'https://hub.example.test/p', token: TOKEN },
    openUrl: (url) => opened.push(url),
    popOut: () => undefined,
    closeWindow: () => undefined,
    socketFactory: factory,
    fetcher: () => Promise.reject(new Error('unused')),
    checkForUpdates: () => Promise.resolve('current'),
  })
  expect(await host.checkForUpdates?.()).toBe('current')
  expect(host.platform).toBe('desktop')
  expect(host.hub).toEqual({ origin: 'https://hub.example.test/p', auth: { bearer: TOKEN } })
  expect(host.socketFactory).toBe(factory)
  host.openUrl('https://example.test')
  expect(opened).toEqual(['https://example.test'])
  await host.storage.set('sidebar', '300')
  expect(await store.get('ui.sidebar')).toBe('300')
  await store.set('hub-origin', 'https://hub.example.test/p')
  expect(await host.storage.keys()).toEqual(['sidebar'])
  expect(await host.storage.get('hub')).toBeNull()
})

test('a 401 on any hub call reports the revoked device and still returns the response', async () => {
  let revoked = 0
  const guarded = revocableFetch(
    (input) => Promise.resolve(new Response(null, { status: urlOf(input).endsWith('/gone') ? 401 : 200 })),
    () => {
      revoked += 1
    },
  )
  expect((await guarded('https://hub.example.test/ok')).status).toBe(200)
  expect(revoked).toBe(0)
  expect((await guarded('https://hub.example.test/gone')).status).toBe(401)
  expect(revoked).toBe(1)
})

function rawSocket() {
  const state: { listener: ((message: RawMessage) => void) | undefined; disconnected: number } = { listener: undefined, disconnected: 0 }
  const socket: RawSocket = {
    addListener: (listener) => {
      state.listener = listener
    },
    disconnect: () => {
      state.disconnected += 1
      return Promise.resolve()
    },
  }
  return { socket, state }
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

test('the socket connects with the bearer header, forwards text frames and reports the close code', async () => {
  const { socket, state } = rawSocket()
  const seen: { url: string; headers: Record<string, string> }[] = []
  const factory = bearerSocketFactory((url, config) => {
    seen.push({ url, headers: config.headers })
    return Promise.resolve(socket)
  }, TOKEN)
  const events: string[] = []
  const handle = factory('wss://hub.example.test/ws', {
    open: () => events.push('open'),
    message: (data) => events.push(`message:${data}`),
    close: (code) => events.push(`close:${String(code)}`),
  })
  await settle()
  expect(seen).toEqual([{ url: 'wss://hub.example.test/ws', headers: { authorization: `Bearer ${TOKEN}` } }])
  state.listener?.({ type: 'Text', data: '{"kind":"beat"}' })
  state.listener?.({ type: 'Ping', data: [] })
  state.listener?.({ type: 'Close', data: { code: 4401, reason: 'revoked' } })
  state.listener?.({ type: 'Close', data: null })
  expect(events).toEqual(['open', 'message:{"kind":"beat"}', 'close:4401'])
  handle.close()
  expect(state.disconnected).toBe(1)
})

test('a failed connect reports an abnormal close and a close before the connect finishes drops the socket', async () => {
  const events: string[] = []
  const handlers = { open: () => events.push('open'), message: () => undefined, close: (code: number) => events.push(`close:${String(code)}`) }
  bearerSocketFactory(() => Promise.reject(new Error('refused')), TOKEN)('wss://x', handlers)
  await settle()
  expect(events).toEqual(['close:1006'])
  const { socket, state } = rawSocket()
  const early = bearerSocketFactory(() => Promise.resolve(socket), TOKEN)('wss://x', handlers)
  early.close()
  await settle()
  expect(state.disconnected).toBe(1)
  expect(events).toEqual(['close:1006'])
})

test('the desktop download fetches the file through the injected fetcher with the bearer token and saves it from a blob address', async () => {
  const calls: { url: string; auth: string | null }[] = []
  const links: { href: string; download: string }[] = []
  const real = { fetch: globalThis.fetch, document: Reflect.get(globalThis, 'document') as unknown }
  Object.assign(globalThis, {
    fetch: () => Promise.reject(new Error('the webview fetch must not be used')),
    document: {
      createElement: () => {
        const link = { href: '', download: '', rel: '', click: () => links.push({ href: link.href, download: link.download }), remove: () => undefined }
        return link
      },
      body: { append: () => undefined },
    },
  })
  try {
    const host = desktopHost({
      store: memoryStore(),
      credentials: { origin: 'https://hub.example.test/p', token: TOKEN },
      openUrl: () => undefined,
      popOut: () => undefined,
      closeWindow: () => undefined,
      socketFactory: bearerSocketFactory(() => Promise.reject(new Error('unused')), TOKEN),
      checkForUpdates: () => Promise.resolve('current'),
      fetcher: (input, init) => {
        calls.push({ url: urlOf(input), auth: new Headers(init?.headers).get('authorization') })
        return Promise.resolve(new Response('data'))
      },
    })
    await host.download('file1', 'a.png')
    expect(calls).toEqual([{ url: 'https://hub.example.test/p/api/files/file1', auth: `Bearer ${TOKEN}` }])
    expect(links.length).toBe(1)
    expect([links[0]?.href.startsWith('blob:'), links[0]?.download]).toEqual([true, 'a.png'])
  } finally {
    Object.assign(globalThis, { fetch: real.fetch, document: real.document })
  }
})

test('the desktop download rejects when the hub does not answer with a file', async () => {
  const host = desktopHost({
    store: memoryStore(),
    credentials: { origin: 'https://hub.example.test/p', token: TOKEN },
    openUrl: () => undefined,
    popOut: () => undefined,
    closeWindow: () => undefined,
    socketFactory: bearerSocketFactory(() => Promise.reject(new Error('unused')), TOKEN),
    checkForUpdates: () => Promise.resolve('current'),
    fetcher: () => Promise.resolve(new Response('missing', { status: 404 })),
  })
  const failure = await host.download('file1', 'a.png').then(
    () => undefined,
    (error: unknown) => error,
  )
  expect(failure).toBeInstanceOf(Error)
})
