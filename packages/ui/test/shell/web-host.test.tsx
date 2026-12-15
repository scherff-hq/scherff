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
