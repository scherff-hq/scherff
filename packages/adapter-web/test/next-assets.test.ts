import { afterEach, expect, test } from 'bun:test'
import type { Adapter } from '@scherff/sdk'
import { cleanRigs, rig } from '@scherff/sdk/testing'
import { createAdapter } from '../src/index'
import { listening, signedIn } from './support'

const running: Adapter[] = []

afterEach(async () => {
  for (const adapter of running.splice(0)) await adapter.stop()
  cleanRigs()
})

async function up(basePath = '/'): Promise<{ base: string; cookie: string }> {
  const rigged = rig()
  const adapter = createAdapter({ publicOrigin: 'http://127.0.0.1', port: 0, otaAdminPort: 0, basePath })
  running.push(adapter)
  await adapter.start(rigged.ctx)
  const { hostname, port } = listening(rigged)
  const base = `http://${hostname}:${String(port)}`
  return { base, cookie: await signedIn(base, rigged, 'http://127.0.0.1', basePath) }
}

test('the root page sends anonymous visitors to the login page and shows the app root after sign in', async () => {
  const { base, cookie } = await up()
  const anonymous = await fetch(`${base}/`, { redirect: 'manual' })
  expect(anonymous.status).toBe(303)
  expect(anonymous.headers.get('location')).toBe('/login')
  const page = await fetch(`${base}/`, { headers: { cookie } })
  expect(page.status).toBe(200)
  expect(page.headers.get('content-type')).toContain('text/html')
  expect(page.headers.get('cache-control')).toBe('no-cache')
  expect(await page.text()).toContain('scherff-app')
  const same = await fetch(`${base}/index.html`, { headers: { cookie } })
  expect(same.status).toBe(200)
})

test('the assets are served with immutable caching', async () => {
  const { base, cookie } = await up()
  const html = await (await fetch(`${base}/`, { headers: { cookie } })).text()
  const names = [...html.matchAll(/(?:src|href)="\.\/([^"]+\.(?:js|css))"/g)].map((m) => m[1] ?? '')
  expect(names.length).toBeGreaterThan(0)
  for (const name of names) {
    const response = await fetch(`${base}/${name}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('immutable')
  }
})

test('the root page ships the Roboto fonts and the app icon as files of its own', async () => {
  const { base, cookie } = await up()
  const html = await (await fetch(`${base}/`, { headers: { cookie } })).text()
  expect(html).toContain('./favicon-')
  const sheets = [...html.matchAll(/href="\.\/([^"]+\.css)"/g)].map((m) => m[1] ?? '')
  const fonts: string[] = []
  for (const sheet of sheets) {
    const css = await (await fetch(`${base}/${sheet}`)).text()
    fonts.push(...[...css.matchAll(/url\("?\.\/(font-[^")]+\.woff2)"?\)/g)].map((m) => m[1] ?? ''))
  }
  expect(fonts.length).toBe(2)
  for (const font of fonts) {
    const response = await fetch(`${base}/${font}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('font/woff2')
  }
  const icon = /href="\.\/(favicon-[^"]+\.svg)"/.exec(html)?.[1] ?? ''
  expect((await fetch(`${base}/${icon}`)).headers.get('content-type')).toContain('image/svg+xml')
})

test('the pairing page is open to anyone and has the application id and the hub language filled in', async () => {
  const { base } = await up()
  for (const path of ['pair', 'pair.html']) {
    const response = await fetch(`${base}/${path}`, { redirect: 'manual' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    const html = await response.text()
    expect(html).not.toContain('__APP_ID__')
    expect(html).not.toContain('__LOCALE__')
    expect(html).toContain('name="scherff-app-id"')
  }
})

const BASE_META = /<meta name="scherff-base" content="([^"]*)"/

test('the pages carry the base path so the panel and the pair link follow a non-root base', async () => {
  for (const basePath of ['/', '/hub/']) {
    const { base, cookie } = await up(basePath)
    const index = await (await fetch(`${base}${basePath}`, { headers: { cookie } })).text()
    expect(BASE_META.exec(index)?.[1]).toBe(basePath)
    const pair = await (await fetch(`${base}${basePath}pair`)).text()
    expect(BASE_META.exec(pair)?.[1]).toBe(basePath)
    expect(index).not.toContain('__BASE__')
    expect(pair).not.toContain('__BASE__')
  }
})
