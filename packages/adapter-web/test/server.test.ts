import { afterEach, expect, test } from 'bun:test'
import { networkInterfaces } from 'node:os'
import type { Adapter } from '@scherff/sdk'
import { createAdapter } from '../src/index'
import { listening, signedIn } from './support'
import { cleanRigs, rejection, rig } from '@scherff/sdk/testing'
import type { Rig } from '@scherff/sdk/testing'

const running: Adapter[] = []

afterEach(async () => {
  for (const adapter of running.splice(0)) await adapter.stop()
  cleanRigs()
})

async function up(extra: Record<string, unknown> = {}): Promise<{ adapter: Adapter; rigged: Rig; base: string; cookie: string }> {
  const adapter = createAdapter({ publicOrigin: 'http://127.0.0.1', port: 0, otaAdminPort: 0, ...extra })
  const rigged = rig()
  running.push(adapter)
  await adapter.start(rigged.ctx)
  const { hostname, port } = listening(rigged)
  const base = `http://${hostname}:${String(port)}`
  const origin = typeof extra.publicOrigin === 'string' ? extra.publicOrigin : 'http://127.0.0.1'
  return { adapter, rigged, base, cookie: await signedIn(base, rigged, origin, typeof extra.basePath === 'string' ? extra.basePath : '/') }
}

test('start binds 127.0.0.1 only and logs the address through ctx.log', async () => {
  const { rigged, base } = await up()
  const { hostname, port } = listening(rigged)
  expect(hostname).toBe('127.0.0.1')
  expect(port).toBeGreaterThan(0)
  expect((await fetch(`${base}/`)).status).toBe(200)
  const outside = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === 'IPv4' && !entry.internal)
  if (outside !== undefined) await rejection(fetch(`http://${outside.address}:${String(port)}/`, { signal: AbortSignal.timeout(500) }))
})

test('stop frees the port', async () => {
  const { adapter, base } = await up()
  await adapter.stop()
  await rejection(fetch(`${base}/`, { signal: AbortSignal.timeout(2000) }))
})

test('a taken update admin port leaves the web adapter running and stoppable', async () => {
  const blocker = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('x') })
  try {
    const { adapter, rigged, base } = await up({ otaAdminPort: blocker.port })
    expect((await fetch(`${base}/`)).status).toBe(200)
    expect(rigged.logged.some((entry) => entry.message === 'update admin is unavailable')).toBe(true)
    expect(listening(rigged).port).toBeGreaterThan(0)
    await adapter.stop()
    await rejection(fetch(`${base}/`, { signal: AbortSignal.timeout(2000) }))
  } finally {
    await blocker.stop(true)
  }
})

test('index.html is no-cache and hashed assets are cached for a year', async () => {
  const { base, cookie } = await up()
  const index = await fetch(`${base}/`, { headers: { cookie } })
  expect(index.headers.get('cache-control')).toBe('no-cache')
  expect(index.headers.get('content-type')).toContain('text/html')
  const html = await index.text()
  const names = [...html.matchAll(/(?:src|href)="\.?\/?([^"]+\.(?:js|css))"/g)].map((m) => m[1] ?? '')
  expect(names.length).toBeGreaterThanOrEqual(2)
  for (const name of names) {
    const asset = await fetch(`${base}/${name}`)
    expect(asset.status).toBe(200)
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(asset.headers.get('x-content-type-options')).toBe('nosniff')
  }
  const css = await (await fetch(`${base}/${names.find((n) => n.endsWith('.css')) ?? ''}`)).text()
  const fonts = [...css.matchAll(/url\(["']?\.\/(font-[a-f0-9]+\.woff2)["']?\)/g)].map((m) => m[1] ?? '')
  expect(fonts.length).toBe(2)
  for (const font of fonts) expect((await fetch(`${base}/${font}`)).headers.get('content-type')).toBe('font/woff2')
})

test('every response carries the security headers', async () => {
  const { base, cookie } = await up()
  for (const path of ['/', '/missing', '/login', '/api/boot']) {
    const response = await fetch(`${base}${path}`, { headers: { cookie } })
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('referrer-policy')).toBe('same-origin')
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
  }
})

test('the panel lives under the base path only', async () => {
  const { base, cookie } = await up({ basePath: '/panel/' })
  expect((await fetch(`${base}/panel/`, { headers: { cookie } })).status).toBe(200)
  expect((await fetch(`${base}/`)).status).toBe(404)
  expect((await fetch(`${base}/panel`, { redirect: 'manual' })).status).toBe(404)
})

test('unknown paths are 404 and writes are 405', async () => {
  const { base } = await up()
  expect((await fetch(`${base}/nothing`)).status).toBe(404)
  expect((await fetch(`${base}/`, { method: 'POST', body: '{}' })).status).toBe(405)
})

test('starting twice is refused', async () => {
  const { adapter, rigged } = await up()
  expect((await rejection(adapter.start(rigged.ctx))).message).toContain('already started')
})
