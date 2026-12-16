import { afterEach, expect, test } from 'bun:test'
import { cleanup } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { decodeFromPage, decodeToPage, encode, pagePort, proxyScreen } from '../../src/terminal/bridge'
import type { FromPage, ToPage } from '../../src/terminal/bridge'
import type { ScreenEngine } from '../../src/terminal/engine'
import type { FakeScreen } from './support'
import { CONV, fakeScreen, flush, STREAM, termRig, ulid } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

function phoneEngine(pageScreens: FakeScreen[]): ScreenEngine {
  const toNative: ((message: FromPage) => void)[] = []
  let ready: () => void = () => undefined
  const readyPromise = new Promise<void>((resolve) => {
    ready = resolve
  })
  const port = pagePort(
    (message) => {
      const raw = encode(message)
      queueMicrotask(() => {
        const received = decodeFromPage(raw)
        if (received === undefined) return
        if (received.type === 'ready') ready()
        for (const listener of toNative) listener(received)
      })
    },
    (size) => {
      const screen = fakeScreen(size)
      pageScreens.push(screen)
      return Promise.resolve(screen)
    },
    () => undefined,
  )
  return () => (size) =>
    proxyScreen(
      {
        post: (message: ToPage) => {
          const raw = encode(message)
          queueMicrotask(() => {
            const received = decodeToPage(raw)
            if (received !== undefined) port.receive(received)
          })
        },
        ready: readyPromise,
        listen: (listener) => {
          toNative.push(listener)
        },
      },
      size,
    )
}

async function script(rig: ReturnType<typeof termRig>, typer: () => { type(data: string): void }): Promise<string[]> {
  rig.open(ulid(CONV))
  await flush()
  typer().type('l')
  typer().type('s')
  await flush()
  rig.click('term-key-esc')
  await flush()
  typer().type('-la')
  await flush()
  rig.click('term-key-enter')
  await flush()
  rig.event({ type: 'term.data', streamId: STREAM, data: 'out1' })
  rig.event({ type: 'term.data', streamId: STREAM, data: 'out2' })
  await flush()
  return rig.calls('term/input').map((call) => (call.body as { input: { typed: string } }).input.typed)
}

test('opens the same terminal on web and inside the phone web view and keeps keystrokes in order', async () => {
  const web = termRig()
  const typedOnWeb = await script(web, () => web.screen())
  const webWrites = web.screen().writes
  cleanup()

  const pageScreens: FakeScreen[] = []
  const phone = termRig({ engine: phoneEngine(pageScreens) })
  const typedOnPhone = await script(phone, () => {
    const found = pageScreens.at(-1)
    if (found === undefined) throw new Error('no page screen')
    return found
  })
  expect(typedOnPhone.join('')).toBe('ls\x1b-la\r')
  expect(typedOnPhone.join('')).toBe(typedOnWeb.join(''))
  expect(pageScreens.at(-1)?.writes).toEqual(webWrites)
  expect(phone.stateText()).toBe(web.stateText())
  expect(phone.view.getAllByRole('button').length).toBe(web.view.getAllByRole('button').length)
})

test('the phone web view follows the application cursor mode announced by the page', async () => {
  const pageScreens: FakeScreen[] = []
  const phone = termRig({ engine: phoneEngine(pageScreens) })
  phone.open()
  await flush()
  const page = pageScreens.at(-1)
  if (page === undefined) throw new Error('no page screen')
  page.cursorKeys = true
  phone.event({ type: 'term.data', streamId: STREAM, data: '\x1b[?1h' })
  await flush()
  phone.click('term-key-up')
  await flush()
  expect(phone.calls('term/input').map((call) => (call.body as { input: { typed: string } }).input.typed)).toEqual(['\x1bOA'])
})

test('the phone web view frozen, resized and refit messages reach the page screen', async () => {
  const pageScreens: FakeScreen[] = []
  const phone = termRig({ engine: phoneEngine(pageScreens) })
  phone.reply.open = () => ({ body: { streamId: STREAM, cols: 80, rows: 24, cursorX: 0, cursorY: 0, snapshot: 'x', readOnly: true } })
  phone.open()
  await flush()
  const page = pageScreens.at(-1)
  expect([page?.frozen, page?.reflows.length]).toEqual([true, 1])
  phone.event({ type: 'term.reset', streamId: STREAM, view: { cols: 100, rows: 30, cursorX: 0, cursorY: 0, snapshot: 'fresh' } })
  await flush()
  expect([page?.resets, page?.resizes, page?.fits]).toEqual([1, [[100, 30]], [0]])
  phone.close()
  await flush()
  expect(page?.disposed).toBe(true)
})

test('bridge messages that are not text or not a message are ignored', () => {
  expect([decodeToPage(5), decodeToPage('not json'), decodeToPage('{"a":1}'), decodeFromPage('null')]).toEqual([undefined, undefined, undefined, undefined])
  expect(decodeToPage(encode({ type: 'write', data: 'x' }))).toEqual({ type: 'write', data: 'x' })
})

test('messages sent while the page screen is still being created are applied once it exists', async () => {
  const posted: FromPage[] = []
  let release: (screen: FakeScreen) => void = () => undefined
  const slow = new Promise<FakeScreen>((resolve) => {
    release = resolve
  })
  const port = pagePort(
    (message) => posted.push(message),
    () => slow,
    () => undefined,
  )
  port.receive({ type: 'init', cols: 80, rows: 24 })
  port.receive({ type: 'write', data: 'last output' })
  port.receive({ type: 'reflow', width: 300, height: 400 })
  port.receive({ type: 'exit' })
  const screen = fakeScreen({ cols: 80, rows: 24 })
  expect(screen.writes).toEqual([])
  release(screen)
  await flush()
  expect(screen.writes).toEqual(['last output'])
  expect(screen.reflows).toEqual([[300, 400]])
  expect(screen.frozen).toBe(true)
  port.receive({ type: 'write', data: 'later' })
  expect(screen.writes).toEqual(['last output', 'later'])
})
