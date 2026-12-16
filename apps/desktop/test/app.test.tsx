import { act, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { setUiLocale } from '@scherff/client'
import { domInstalled, installDom } from '../../../packages/ui/test/dom'
import { renderUi } from '../../../packages/ui/test/render'
import { DesktopApp } from '../src/DesktopApp'
import type { DesktopEnv } from '../src/DesktopApp'
import { createUpdates } from '../src/updates'
import type { PendingUpdate, Updates } from '../src/updates'
import { loadCredentials, saveCredentials } from '../src/credentials'
import { bodyOf, memorySecrets, memoryStore, storedText, urlOf } from './support'

const CODE = 'c'.repeat(43)
const TOKEN = 't'.repeat(43)
const LINK = `https://hub.example.test/pair#c=${CODE}`

interface Call {
  url: string
  init: RequestInit | undefined
}

interface Links {
  send: (link: string) => void
}

function idleUpdates(): Updates {
  return createUpdates({ check: () => Promise.resolve(null), restart: () => Promise.resolve() })
}

function envFor(
  answer: (url: string) => Response,
  calls: Call[],
  store = memoryStore(),
  secrets = memorySecrets(),
  links: Links = { send: () => undefined },
  updates: Updates = idleUpdates(),
): DesktopEnv {
  return {
    store,
    secrets,
    onPairLink: (listener) => {
      links.send = listener
      return () => undefined
    },
    fetcher: (input, init) => {
      calls.push({ url: urlOf(input), init })
      return Promise.resolve(answer(urlOf(input)))
    },
    updates,
    connect: () => Promise.reject(new Error('no socket in this test')),
    openUrl: () => undefined,
    popOut: () => undefined,
    closeWindow: () => undefined,
    deviceName: () => Promise.resolve('Work Mac'),
    appVersion: '0.1.0',
    language: 'en-US',
  }
}

async function flush(): Promise<void> {
  for (let round = 0; round < 8; round += 1) await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

function typeInto(field: HTMLElement, value: string): void {
  ;(field as HTMLInputElement).value = value
}

function header(call: Call | undefined, name: string): string | undefined {
  return new Headers(call?.init?.headers).get(name) ?? undefined
}

beforeEach(() => {
  setUiLocale('en')
  Object.assign(globalThis, { location: { origin: 'tauri://localhost' } })
})

afterEach(() => {
  if (domInstalled()) window.history.replaceState(null, '', '/')
  Reflect.deleteProperty(globalThis, 'location')
})

function popped(): void {
  installDom()
  window.history.replaceState(null, '', '/?term=S1')
}

test('an unpaired desktop asks for the pair link, pairs as a desktop and boots with the bearer token', async () => {
  const calls: Call[] = []
  const env = envFor((url) => (url.endsWith('/pair') ? Response.json({ token: TOKEN, apiVersion: 1 }) : new Response(null, { status: 503 })), calls)
  const view = renderUi(<DesktopApp env={env} />)
  await flush()
  expect(view.getByTestId('desktop-pair')).toBeDefined()
  typeInto(view.getByTestId('desktop-pair-field'), 'nonsense')
  fireEvent.submit(view.getByTestId('desktop-pair-form'))
  expect(view.getByTestId('desktop-pair-error').textContent).toBe('This is not a valid pair link')
  expect(calls).toHaveLength(0)
  typeInto(view.getByTestId('desktop-pair-field'), LINK)
  fireEvent.submit(view.getByTestId('desktop-pair-form'))
  await flush()
  const pair = calls.find((call) => call.url === 'https://hub.example.test/pair')
  expect(bodyOf(pair?.init)).toEqual({ code: CODE, name: 'Work Mac', platform: 'desktop', appVersion: '0.1.0' })
  expect(await loadCredentials(env.store, env.secrets)).toEqual({ origin: 'https://hub.example.test', token: TOKEN })
  const boot = calls.find((call) => call.url.endsWith('/api/boot'))
  expect(boot?.url).toBe('https://hub.example.test/api/boot')
  expect(header(boot, 'authorization')).toBe(`Bearer ${TOKEN}`)
  expect(view.queryByTestId('desktop-pair')).toBeNull()
  expect(await storedText(env.store)).not.toContain(TOKEN)
})

test('a restart keeps the session: the stored token boots the app without pairing again', async () => {
  const store = memoryStore()
  const secrets = memorySecrets()
  await saveCredentials(store, secrets, { origin: 'https://hub.example.test', token: TOKEN })
  const calls: Call[] = []
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 503 }), calls, store, secrets)} />)
  await flush()
  expect(view.queryByTestId('desktop-pair')).toBeNull()
  expect(calls.some((call) => call.url.endsWith('/pair'))).toBe(false)
  expect(
    header(
      calls.find((call) => call.url.endsWith('/api/boot')),
      'authorization',
    ),
  ).toBe(`Bearer ${TOKEN}`)
})

test('a revoked device forgets its token and asks to pair again', async () => {
  const store = memoryStore()
  const secrets = memorySecrets()
  await saveCredentials(store, secrets, { origin: 'https://hub.example.test', token: TOKEN })
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 401 }), [], store, secrets)} />)
  await flush()
  expect(view.getByTestId('desktop-pair')).toBeDefined()
  expect(view.getByText('This computer was disconnected')).toBeDefined()
  expect(await loadCredentials(store, secrets)).toBeUndefined()
  expect(secrets.dump()).not.toContain(TOKEN)
})

test('a refused code shows the hub answer and keeps the screen', async () => {
  const calls: Call[] = []
  const view = renderUi(<DesktopApp env={envFor(() => Response.json({ code: 'pair_invalid' }, { status: 401 }), calls)} />)
  await flush()
  typeInto(view.getByTestId('desktop-pair-field'), LINK)
  fireEvent.submit(view.getByTestId('desktop-pair-form'))
  await flush()
  expect(view.getByTestId('desktop-pair-error').textContent).toBe('This code is not valid, has expired or was already used')
})

test('a scherff link asks first, then pairs as a desktop and replaces nothing when cancelled', async () => {
  const calls: Call[] = []
  const links: Links = { send: () => undefined }
  const env = envFor(
    (url) => (url.endsWith('/pair') ? Response.json({ token: TOKEN, apiVersion: 1 }) : new Response(null, { status: 503 })),
    calls,
    memoryStore(),
    memorySecrets(),
    links,
  )
  const view = renderUi(<DesktopApp env={env} />)
  await flush()
  const hub = encodeURIComponent('https://hub.example.test/')
  await act(() => {
    links.send(`scherff://pair?hub=${hub}&code=${CODE}`)
    return Promise.resolve()
  })
  expect(view.getByText('Connect to hub.example.test?')).toBeDefined()
  expect(calls).toHaveLength(0)
  fireEvent.click(view.getByTestId('desktop-confirm-no'))
  expect(view.queryByTestId('desktop-confirm')).toBeNull()
  expect(calls).toHaveLength(0)
  await act(() => {
    links.send(`scherff://pair?hub=${hub}&code=${CODE}`)
    return Promise.resolve()
  })
  fireEvent.click(view.getByTestId('desktop-confirm-yes'))
  await flush()
  const pair = calls.find((call) => call.url === 'https://hub.example.test/pair')
  expect(bodyOf(pair?.init)).toEqual({ code: CODE, name: 'Work Mac', platform: 'desktop', appVersion: '0.1.0' })
  expect(await loadCredentials(env.store, env.secrets)).toEqual({ origin: 'https://hub.example.test', token: TOKEN })
  expect(view.queryByTestId('desktop-confirm')).toBeNull()
  expect(view.queryByTestId('desktop-pair')).toBeNull()
})

test('a scherff link while paired to another hub says it replaces the connection', async () => {
  const store = memoryStore()
  const secrets = memorySecrets()
  await saveCredentials(store, secrets, { origin: 'https://old.example.test', token: TOKEN })
  const links: Links = { send: () => undefined }
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 503 }), [], store, secrets, links)} />)
  await flush()
  await act(() => {
    links.send(`scherff://pair?hub=${encodeURIComponent('https://new.example.test')}&code=${CODE}`)
    return Promise.resolve()
  })
  expect(view.getByText('This computer is connected to old.example.test. Connecting to new.example.test replaces that.')).toBeDefined()
})

test('a garbage link is ignored', async () => {
  const links: Links = { send: () => undefined }
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 503 }), [], memoryStore(), memorySecrets(), links)} />)
  await flush()
  await act(() => {
    links.send('scherff://pair?hub=nope')
    return Promise.resolve()
  })
  expect(view.queryByTestId('desktop-confirm')).toBeNull()
})

async function pairedStore(): Promise<{ store: ReturnType<typeof memoryStore>; secrets: ReturnType<typeof memorySecrets> }> {
  const store = memoryStore()
  const secrets = memorySecrets()
  await saveCredentials(store, secrets, { origin: 'https://hub.example.test', token: TOKEN })
  return { store, secrets }
}

test('a downloaded update shows the restart prompt and the button installs it and restarts', async () => {
  const { store, secrets } = await pairedStore()
  const steps: string[] = []
  const pending: PendingUpdate = {
    download: () => Promise.resolve(void steps.push('download')),
    install: () => Promise.resolve(void steps.push('install')),
  }
  const updates = createUpdates({ check: () => Promise.resolve(pending), restart: () => Promise.resolve(void steps.push('restart')) })
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 503 }), [], store, secrets, undefined, updates)} />)
  await flush()
  expect(view.getByTestId('desktop-update').textContent).toContain('A new version is ready')
  expect(steps).toEqual(['download'])
  fireEvent.click(view.getByTestId('desktop-update-restart'))
  await flush()
  expect(steps).toEqual(['download', 'install', 'restart'])
})

test('no prompt shows while the app is current', async () => {
  const { store, secrets } = await pairedStore()
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 503 }), [], store, secrets)} />)
  await flush()
  expect(view.queryByTestId('desktop-update')).toBeNull()
})

test('a failed restart shows the reason in the prompt', async () => {
  const { store, secrets } = await pairedStore()
  const pending: PendingUpdate = { download: () => Promise.resolve(), install: () => Promise.reject(new Error('disk full')) }
  const updates = createUpdates({ check: () => Promise.resolve(pending), restart: () => Promise.resolve() })
  const view = renderUi(<DesktopApp env={envFor(() => new Response(null, { status: 503 }), [], store, secrets, undefined, updates)} />)
  await flush()
  fireEvent.click(view.getByTestId('desktop-update-restart'))
  await flush()
  expect(view.getByTestId('desktop-update').textContent).toContain('Could not restart for the update: disk full')
})

test('no update check runs before pairing and the first one uses the paired hub origin', async () => {
  const origins: string[] = []
  const updates = createUpdates({
    check: (origin) => {
      origins.push(origin)
      return Promise.resolve(null)
    },
    restart: () => Promise.resolve(),
  })
  const env = envFor(
    (url) => (url.endsWith('/pair') ? Response.json({ token: TOKEN, apiVersion: 1 }) : new Response(null, { status: 503 })),
    [],
    undefined,
    undefined,
    undefined,
    updates,
  )
  const view = renderUi(<DesktopApp env={env} />)
  await flush()
  expect(origins).toEqual([])
  typeInto(view.getByTestId('desktop-pair-field'), LINK)
  fireEvent.submit(view.getByTestId('desktop-pair-form'))
  await flush()
  expect(origins).toEqual(['https://hub.example.test'])
})

test('a terminal window without a pairing closes itself instead of offering to pair', async () => {
  popped()
  const closed: number[] = []
  const view = renderUi(<DesktopApp env={{ ...envFor(() => new Response(null, { status: 503 }), []), closeWindow: () => closed.push(1) }} />)
  await flush()
  expect(view.queryByTestId('desktop-pair')).toBeNull()
  expect(closed).toEqual([1])
})

test('a paired terminal window runs no update check and listens for no pair links', async () => {
  popped()
  const store = memoryStore()
  const secrets = memorySecrets()
  await saveCredentials(store, secrets, { origin: 'https://hub.example.test', token: TOKEN })
  const origins: string[] = []
  const updates = createUpdates({
    check: (origin) => {
      origins.push(origin)
      return Promise.resolve(null)
    },
    restart: () => Promise.resolve(),
  })
  let listening = false
  const env = envFor(() => new Response(null, { status: 503 }), [], store, secrets, undefined, updates)
  renderUi(
    <DesktopApp
      env={{
        ...env,
        onPairLink: () => {
          listening = true
          return () => undefined
        },
      }}
    />,
  )
  await flush()
  expect(origins).toEqual([])
  expect(listening).toBe(false)
})
