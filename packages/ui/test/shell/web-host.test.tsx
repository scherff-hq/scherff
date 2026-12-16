import { afterEach, beforeEach, expect, test } from 'bun:test'
import { installDom } from '../dom'
import { webHost } from '../../web/host.web'

beforeEach(() => {
  installDom()
})

afterEach(() => {
  document.head.querySelectorAll('meta[name="scherff-base"]').forEach((node) => {
    node.remove()
  })
})

function withBase(content: string): void {
  const meta = document.createElement('meta')
  meta.setAttribute('name', 'scherff-base')
  meta.setAttribute('content', content)
  document.head.append(meta)
}

test('the web host reaches the hub at the page origin when the page has no base path', async () => {
  const host = webHost()
  expect(host.hub).toEqual({ origin: location.origin, auth: 'cookie' })
  expect(await host.fileUrl('f1')).toBe(`${location.origin}/api/files/f1`)
})

test('the web host reaches the hub under the base path the server put in the page', async () => {
  withBase('/hub/')
  const host = webHost()
  expect(host.hub).toEqual({ origin: `${location.origin}/hub`, auth: 'cookie' })
  expect(await host.fileUrl('f1')).toBe(`${location.origin}/hub/api/files/f1`)
})

test('a base that is not a path is ignored', () => {
  withBase('https://evil.test/')
  expect(webHost().hub).toEqual({ origin: location.origin, auth: 'cookie' })
})

test('the web download refuses a hub answer that is not a file so the caller can warn', async () => {
  const real = globalThis.fetch
  Object.assign(globalThis, { fetch: () => Promise.resolve(new Response('missing', { status: 404 })) })
  try {
    const failure = await webHost()
      .download('f1', 'a.txt')
      .then(
        () => undefined,
        (error: unknown) => error,
      )
    expect(failure).toBeInstanceOf(Error)
  } finally {
    Object.assign(globalThis, { fetch: real })
  }
})

test('the web host offers no popped terminal on the normal page and opens a named popup window for a pop out', () => {
  const opened: unknown[][] = []
  const real = window.open.bind(window)
  Object.assign(window, { open: (...args: unknown[]) => opened.push(args) })
  try {
    const host = webHost()
    expect(host.popout).toBeUndefined()
    expect(host.popOut?.('S1')).toBe(true)
    expect(opened).toHaveLength(1)
    expect(String(opened[0]?.[0])).toBe(`${location.origin}${location.pathname}?term=S1`)
    expect(opened[0]?.[1]).toBe('term-S1')
    expect(String(opened[0]?.[2])).toContain('popup')
    Object.assign(window, { open: () => null })
    expect(host.popOut?.('S2')).toBe(false)
  } finally {
    Object.assign(window, { open: real })
  }
})

test('a page opened with the terminal query is a popped terminal that closes its own window', () => {
  const closed: number[] = []
  const realClose = window.close.bind(window)
  window.history.replaceState(null, '', '/?term=S1')
  Object.assign(window, { close: () => closed.push(1) })
  try {
    const host = webHost()
    expect(host.popout?.sessionId).toBe('S1')
    host.popout?.close()
    expect(closed).toEqual([1])
  } finally {
    Object.assign(window, { close: realClose })
    window.history.replaceState(null, '', '/')
  }
})
