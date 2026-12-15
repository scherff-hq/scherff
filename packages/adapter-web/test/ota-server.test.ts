import { afterEach, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import { cleanRigs, fakeCore } from '@scherff/sdk/testing'
import { startSite } from './api-support'
import { sites, upSite } from './pair-support'

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

test('updates are served without a login and administered with the stored token', async () => {
  const up = await upSite({ otaMaxUploadBytes: 64 * 1024 * 1024 })
  const base = up.site.base
  const adminBase = up.site.adminBase
  expect((await fetch(`${base}/ota/hot-updater/version`)).status).toBe(200)
  expect((await fetch(`${base}/ota/apk/latest.json`)).status).toBe(404)
  const token = readFileSync(join(up.dataDir, 'ota', 'admin-token'), 'utf8').trim()
  const big = new Uint8Array(30 * 1024 * 1024)
  expect((await fetch(`${adminBase}/ota/admin/apk/7`, { method: 'PUT', body: big, headers: { 'x-version-name': '1.0.0' } })).status).toBe(401)
  const put = await fetch(`${adminBase}/ota/admin/apk/7`, {
    method: 'PUT',
    body: big,
    headers: { authorization: `Bearer ${token}`, 'x-version-name': '1.0.0' },
  })
  expect(put.status).toBe(204)
  const latest = (await (await fetch(`${base}/ota/apk/latest.json`)).json()) as { size: number }
  expect(latest.size).toBe(big.byteLength)
})

test('desktop updates are served without a login and uploaded through the admin listener', async () => {
  const up = await upSite({ otaMaxUploadBytes: 64 * 1024 * 1024 })
  expect((await fetch(`${up.site.base}/ota/desktop/darwin-aarch64/latest.json`)).status).toBe(204)
  const token = readFileSync(join(up.dataDir, 'ota', 'admin-token'), 'utf8').trim()
  const headers = { 'x-platform': 'darwin-aarch64', 'x-signature': Buffer.from('sig').toString('base64') }
  expect(
    (await fetch(`${up.site.base}/ota/admin/desktop/0.2.0`, { method: 'PUT', body: 'x', headers: { ...headers, authorization: `Bearer ${token}` } })).status,
  ).toBe(404)
  const put = await fetch(`${up.site.adminBase}/ota/admin/desktop/0.2.0`, {
    method: 'PUT',
    body: 'tar',
    headers: { ...headers, authorization: `Bearer ${token}` },
  })
  expect(put.status).toBe(204)
  const manifest = (await (await fetch(`${up.site.base}/ota/desktop/darwin-aarch64/latest.json`)).json()) as {
    version: string
    platforms: Record<string, { url: string }>
  }
  expect(manifest.version).toBe('0.2.0')
  const url = manifest.platforms['darwin-aarch64']?.url ?? ''
  expect(await (await fetch(`${up.site.base}${new URL(url).pathname}`)).text()).toBe('tar')
})

test('the admin routes exist only on their own listener and the main one keeps the small body limit', async () => {
  const up = await upSite({ otaMaxUploadBytes: 64 * 1024 * 1024 })
  const token = readFileSync(join(up.dataDir, 'ota', 'admin-token'), 'utf8').trim()
  const headers = { authorization: `Bearer ${token}`, 'x-version-name': '1.0.0' }
  expect((await fetch(`${up.site.base}/ota/admin/apk/7`, { method: 'PUT', body: 'x', headers })).status).toBe(404)
  expect((await fetch(`${up.site.adminBase}/api/state`)).status).toBe(404)
  const big = new Uint8Array(FILE_PUT_MAX_BYTES + 2 * 1024 * 1024)
  const refused = await fetch(`${up.site.base}/api/files`, { method: 'PUT', body: big }).catch(() => undefined)
  expect(refused === undefined || refused.status === 413).toBe(true)
})

test('the adapter starts without updates when their storage cannot be opened', async () => {
  const core = fakeCore()
  writeFileSync(join(core.rigged.dataDir, 'ota'), 'not a folder')
  const site = await startSite(core)
  sites.push(site)
  expect((await fetch(`${site.base}/ota/hot-updater/version`)).status).not.toBe(200)
  expect(core.rigged.logged.some((entry) => entry.level === 'error' && entry.message === 'updates are unavailable')).toBe(true)
})
