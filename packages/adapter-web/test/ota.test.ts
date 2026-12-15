import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createOta } from '../src/server/ota'
import type { Ota } from '../src/server/ota'

let dir = ''
let ota: Ota

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ota-'))
  ota = await createOta({
    dir,
    publicOrigin: 'https://hub.example.test',
    basePath: '/',
    maxUploadBytes: 1024 * 1024,
    keepApks: 2,
    keepDesktop: 2,
    log: () => undefined,
  })
})

afterEach(() => {
  ota.close()
  rmSync(dir, { recursive: true, force: true })
})

function call(method: string, path: string, init: { token?: string; body?: BodyInit; headers?: Record<string, string> } = {}): Promise<Response | undefined> {
  const headers: Record<string, string> = { ...init.headers }
  if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`
  return ota.handle(new Request(`https://hub.example.test/${path}`, { method, headers, ...(init.body === undefined ? {} : { body: init.body }) }), path)
}

test('paths outside the update area are not handled', async () => {
  expect(await call('GET', 'api/state')).toBeUndefined()
})

test('the admin token is created once, kept private and reused after a restart', async () => {
  const file = join(dir, 'admin-token')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  const first = readFileSync(file, 'utf8').trim()
  expect(first).toMatch(/^[0-9a-f]{64}$/)
  ota.close()
  ota = await createOta({
    dir,
    publicOrigin: 'https://hub.example.test',
    basePath: '/',
    maxUploadBytes: 1024 * 1024,
    keepApks: 2,
    keepDesktop: 2,
    log: () => undefined,
  })
  expect(readFileSync(file, 'utf8').trim()).toBe(first)
})

test('the client endpoint answers without credentials and the admin endpoint needs the token', async () => {
  const client = await call('GET', 'ota/hot-updater/version')
  expect(client?.status).toBe(200)
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('GET', 'ota/admin/hot-updater/version'))?.status).toBe(401)
  expect((await call('GET', 'ota/admin/hot-updater/version', { token: 'x'.repeat(64) }))?.status).toBe(401)
  expect((await call('GET', 'ota/admin/hot-updater/version', { token }))?.status).toBe(200)
})

test('the admin catalogue is ready after the first start', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('GET', 'ota/admin/hot-updater/release-catalogs', { token }))?.status).toBe(200)
})

test('the client endpoint forwards the file listing post of a bundle download to the update handler', async () => {
  const response = await call('POST', 'ota/hot-updater/artifacts/v2/01a26f23-dce8-7b62-9bd0-f11491d187bf/files', {
    body: '{}',
    headers: { 'content-type': 'application/json' },
  })
  expect(response?.headers.get('content-type')).toContain('json')
})

test('an uploaded file is served publicly and can be checked and removed with the token', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('PUT', 'ota/admin/files/bundles/a/bundle.zip', { body: 'zip' }))?.status).toBe(401)
  expect((await call('PUT', 'ota/admin/files/bundles/a/bundle.zip', { token, body: 'zip' }))?.status).toBe(204)
  const served = await call('GET', 'ota/files/bundles/a/bundle.zip')
  expect(await served?.text()).toBe('zip')
  expect((await call('HEAD', 'ota/admin/files/bundles/a/bundle.zip', { token }))?.status).toBe(200)
  expect((await call('DELETE', 'ota/admin/files/bundles/a/bundle.zip', { token }))?.status).toBe(204)
  expect((await call('GET', 'ota/files/bundles/a/bundle.zip'))?.status).toBe(404)
})

test('a file key that climbs out of the storage folder is refused', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('PUT', 'ota/admin/files/%2e%2e/escape', { token, body: 'x' }))?.status).toBe(400)
  expect((await call('GET', 'ota/files/..%2fadmin-token'))?.status).toBe(400)
})

test('an uploaded apk becomes the latest one with its checksum and a newer code replaces it', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = { 'x-version-name': '0.1.0', 'x-notes': encodeURIComponent('first build') }
  expect((await call('PUT', 'ota/admin/apk/100', { body: 'apk-one', headers }))?.status).toBe(401)
  expect((await call('PUT', 'ota/admin/apk/100', { token, body: 'apk-one', headers }))?.status).toBe(204)
  const latest = (await (await call('GET', 'ota/apk/latest.json'))?.json()) as Record<string, unknown>
  expect(latest).toEqual({
    versionCode: 100,
    versionName: '0.1.0',
    sha256: new Bun.CryptoHasher('sha256').update('apk-one').digest('hex'),
    size: 7,
    url: 'https://hub.example.test/ota/apk/100.apk',
    notes: 'first build',
  })
  expect(await (await call('GET', 'ota/apk/100.apk'))?.text()).toBe('apk-one')
  expect((await call('PUT', 'ota/admin/apk/100', { token, body: 'again', headers }))?.status).toBe(409)
  expect((await call('PUT', 'ota/admin/apk/101', { token, body: 'apk-two', headers }))?.status).toBe(204)
  expect((await (await call('GET', 'ota/apk/latest.json'))?.json()) as { versionCode: number }).toMatchObject({ versionCode: 101 })
})

test('there is no latest apk before the first upload', async () => {
  expect((await call('GET', 'ota/apk/latest.json'))?.status).toBe(404)
})

test('the upload size limit comes from the options', async () => {
  ota.close()
  ota = await createOta({ dir, publicOrigin: 'https://hub.example.test', basePath: '/', maxUploadBytes: 4, keepApks: 2, keepDesktop: 2, log: () => undefined })
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('PUT', 'ota/admin/files/a', { token, body: '12345' }))?.status).toBe(413)
})

test('a half written upload is never served', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('PUT', 'ota/admin/files/a/b.zip.partial', { token, body: 'x' }))?.status).toBe(400)
  expect((await call('GET', 'ota/files/a/b.zip.partial'))?.status).toBe(400)
})

test('an undecodable notes header is refused', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = { 'x-version-name': '0.1.0', 'x-notes': '%E0%A4%A' }
  expect((await call('PUT', 'ota/admin/apk/100', { token, body: 'apk', headers }))?.status).toBe(400)
})

test('only the newest apks are kept', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = { 'x-version-name': '0.1.0' }
  for (const code of [1, 2, 3]) expect((await call('PUT', `ota/admin/apk/${String(code)}`, { token, body: 'apk', headers }))?.status).toBe(204)
  expect((await call('GET', 'ota/apk/1.apk'))?.status).toBe(404)
  expect((await call('GET', 'ota/apk/2.apk'))?.status).toBe(200)
  expect((await call('GET', 'ota/apk/3.apk'))?.status).toBe(200)
})

test('concurrent apk uploads end with the newest one as latest and no leftovers', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = { 'x-version-name': '0.1.0' }
  const codes = [5, 6, 7, 8]
  const results = await Promise.all(codes.map((code) => call('PUT', `ota/admin/apk/${String(code)}`, { token, body: `apk-${String(code)}`, headers })))
  expect(results.every((response) => response?.status === 204 || response?.status === 409)).toBe(true)
  const latest = (await (await call('GET', 'ota/apk/latest.json'))?.json()) as { versionCode: number; sha256: string }
  expect(latest.versionCode).toBe(8)
  expect(latest.sha256).toBe(new Bun.CryptoHasher('sha256').update('apk-8').digest('hex'))
  expect(readdirSync(join(dir, 'apk')).filter((name) => name.endsWith('.partial'))).toEqual([])
})

test('the client endpoint recognises fingerprint release catalog queries as a known route with no catalog yet', async () => {
  const hash = 'a'.repeat(40)
  const response = await call('GET', `ota/hot-updater/release-catalogs/fingerprint/android/cHJvZHVjdGlvbg/${hash}`)
  expect(response?.status).toBe(404)
  expect(response?.headers.get('x-hot-updater-catalog')).toBe('none')
})

test('stale partial files are swept on publish and on startup but fresh ones stay', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000)
  const stale = join(dir, 'apk', 'x.apk.1.partial')
  const fresh = join(dir, 'apk', 'y.apk.2.partial')
  mkdirSync(join(dir, 'apk'), { recursive: true })
  for (const file of [stale, fresh]) writeFileSync(file, 'x')
  utimesSync(stale, old, old)
  await call('PUT', 'ota/admin/apk/20', { token, body: 'apk', headers: { 'x-version-name': '0.1.0' } })
  expect(readdirSync(join(dir, 'apk')).filter((name) => name.endsWith('.partial'))).toEqual(['y.apk.2.partial'])
  ota.close()
  mkdirSync(join(dir, 'files', 'a'), { recursive: true })
  writeFileSync(join(dir, 'files', 'a', 'b.zip.3.partial'), 'x')
  ota = await createOta({
    dir,
    publicOrigin: 'https://hub.example.test',
    basePath: '/',
    maxUploadBytes: 1024,
    keepApks: 2,
    keepDesktop: 2,
    log: () => undefined,
  })
  expect(readdirSync(join(dir, 'apk')).filter((name) => name.endsWith('.partial'))).toEqual([])
  expect(readdirSync(join(dir, 'files', 'a'))).toEqual([])
})

const SIGNATURE = Buffer.from('signature-one').toString('base64')

function desktopHeaders(platform: string, extra: Record<string, string> = {}): Record<string, string> {
  return { 'x-platform': platform, 'x-signature': SIGNATURE, 'x-notes': encodeURIComponent('first desktop'), ...extra }
}

const ARM = 'ota/desktop/darwin-aarch64/latest.json'
const INTEL = 'ota/desktop/darwin-x86_64/latest.json'

test('a platform with no desktop build answers that there is no update', async () => {
  expect((await call('GET', ARM))?.status).toBe(204)
  expect((await call('GET', 'ota/desktop/linux-x86_64/latest.json'))?.status).toBe(404)
})

test('an uploaded desktop build becomes the manifest of its platform and is served publicly', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = desktopHeaders('darwin-aarch64')
  expect((await call('PUT', 'ota/admin/desktop/0.2.0', { body: 'tar', headers }))?.status).toBe(401)
  expect((await call('PUT', 'ota/admin/desktop/0.2.0', { token, body: 'tar', headers }))?.status).toBe(204)
  const response = await call('GET', ARM)
  expect(response?.headers.get('content-type')).toBe('application/json')
  const manifest = (await response?.json()) as { pub_date: string } & Record<string, unknown>
  expect(Number.isNaN(Date.parse(manifest.pub_date))).toBe(false)
  expect(manifest).toEqual({
    version: '0.2.0',
    notes: 'first desktop',
    pub_date: manifest.pub_date,
    platforms: { 'darwin-aarch64': { signature: SIGNATURE, url: 'https://hub.example.test/ota/desktop/0.2.0/darwin-aarch64.app.tar.gz' } },
  })
  expect(await (await call('GET', 'ota/desktop/0.2.0/darwin-aarch64.app.tar.gz'))?.text()).toBe('tar')
  expect((await call('GET', 'ota/desktop/0.2.0/darwin-x86_64.app.tar.gz'))?.status).toBe(404)
  expect((await call('GET', 'ota/desktop/0.2.0/linux-x86_64.app.tar.gz'))?.status).toBe(404)
  expect((await call('GET', INTEL))?.status).toBe(204)
})

test('a newer version on one platform leaves the other platform on its own latest build', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('PUT', 'ota/admin/desktop/0.2.0', { token, body: 'arm', headers: desktopHeaders('darwin-aarch64') }))?.status).toBe(204)
  expect((await call('PUT', 'ota/admin/desktop/0.2.0', { token, body: 'intel', headers: desktopHeaders('darwin-x86_64') }))?.status).toBe(204)
  expect((await call('PUT', 'ota/admin/desktop/0.3.0', { token, body: 'arm3', headers: desktopHeaders('darwin-aarch64') }))?.status).toBe(204)
  const arm = (await (await call('GET', ARM))?.json()) as { version: string; platforms: Record<string, unknown> }
  const intel = (await (await call('GET', INTEL))?.json()) as { version: string; platforms: Record<string, unknown> }
  expect([arm.version, Object.keys(arm.platforms)]).toEqual(['0.3.0', ['darwin-aarch64']])
  expect([intel.version, Object.keys(intel.platforms)]).toEqual(['0.2.0', ['darwin-x86_64']])
  expect((await call('PUT', 'ota/admin/desktop/0.2.0', { token, body: 'again', headers: desktopHeaders('darwin-x86_64') }))?.status).toBe(409)
})

test('a newer desktop version replaces the manifest and an older one is refused', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = desktopHeaders('darwin-aarch64')
  const version = async (): Promise<string> => ((await (await call('GET', ARM))?.json()) as { version: string }).version
  expect((await call('PUT', 'ota/admin/desktop/0.10.0', { token, body: 'ten', headers }))?.status).toBe(204)
  expect((await call('PUT', 'ota/admin/desktop/0.9.0', { token, body: 'nine', headers }))?.status).toBe(409)
  expect(await version()).toBe('0.10.0')
  expect((await call('PUT', 'ota/admin/desktop/0.11.0', { token, body: 'eleven', headers }))?.status).toBe(204)
  expect(await version()).toBe('0.11.0')
})

test('desktop uploads with a bad version, platform, signature or notes are refused', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const good = desktopHeaders('darwin-aarch64')
  for (const version of ['1.0', '1.02.3', '01.2.3', '1.2.3-beta', '1234567890.0.0', '1.2.3.4'])
    expect((await call('PUT', `ota/admin/desktop/${version}`, { token, body: 'x', headers: good }))?.status).toBe(400)
  expect((await call('PUT', 'ota/admin/desktop/..', { token, body: 'x', headers: good }))?.status).toBe(400)
  expect((await call('PUT', 'ota/admin/desktop/1.0.0', { token, body: 'x', headers: desktopHeaders('linux-x86_64') }))?.status).toBe(400)
  expect((await call('PUT', 'ota/admin/desktop/1.0.0', { token, body: 'x', headers: { ...good, 'x-platform': '' } }))?.status).toBe(400)
  expect((await call('PUT', 'ota/admin/desktop/1.0.0', { token, body: 'x', headers: { ...good, 'x-signature': 'not base64!' } }))?.status).toBe(400)
  expect((await call('PUT', 'ota/admin/desktop/1.0.0', { token, body: 'x', headers: { ...good, 'x-notes': '%E0%A4%A' } }))?.status).toBe(400)
  expect((await call('GET', 'ota/admin/desktop/1.0.0', { token }))?.status).toBe(405)
  expect((await call('GET', ARM))?.status).toBe(204)
})

test('the upload size limit applies to desktop builds', async () => {
  ota.close()
  ota = await createOta({ dir, publicOrigin: 'https://hub.example.test', basePath: '/', maxUploadBytes: 4, keepApks: 2, keepDesktop: 2, log: () => undefined })
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  expect((await call('PUT', 'ota/admin/desktop/1.0.0', { token, body: '12345', headers: desktopHeaders('darwin-aarch64') }))?.status).toBe(413)
  expect((await call('GET', ARM))?.status).toBe(204)
})

test('only the newest desktop versions are kept', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = desktopHeaders('darwin-aarch64')
  for (const version of ['0.2.0', '0.3.0', '0.10.0'])
    expect((await call('PUT', `ota/admin/desktop/${version}`, { token, body: 'tar', headers }))?.status).toBe(204)
  expect((await call('GET', 'ota/desktop/0.2.0/darwin-aarch64.app.tar.gz'))?.status).toBe(404)
  expect((await call('GET', 'ota/desktop/0.3.0/darwin-aarch64.app.tar.gz'))?.status).toBe(200)
  expect((await call('GET', 'ota/desktop/0.10.0/darwin-aarch64.app.tar.gz'))?.status).toBe(200)
})

test('concurrent desktop uploads end with the newest one as latest and no leftovers', async () => {
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  const headers = desktopHeaders('darwin-aarch64')
  const versions = ['1.0.5', '1.0.6', '1.0.7', '1.0.8']
  const results = await Promise.all(versions.map((version) => call('PUT', `ota/admin/desktop/${version}`, { token, body: `tar-${version}`, headers })))
  expect(results.every((response) => response?.status === 204 || response?.status === 409)).toBe(true)
  expect(((await (await call('GET', ARM))?.json()) as { version: string }).version).toBe('1.0.8')
  const leftovers = readdirSync(join(dir, 'desktop'), { recursive: true }).filter((name) => String(name).endsWith('.partial'))
  expect(leftovers).toEqual([])
})

test('stale desktop partial files are swept on startup', async () => {
  ota.close()
  mkdirSync(join(dir, 'desktop', '1.0.0'), { recursive: true })
  writeFileSync(join(dir, 'desktop', '1.0.0', 'darwin-aarch64.app.tar.gz.1.partial'), 'x')
  ota = await createOta({
    dir,
    publicOrigin: 'https://hub.example.test',
    basePath: '/',
    maxUploadBytes: 1024,
    keepApks: 2,
    keepDesktop: 2,
    log: () => undefined,
  })
  expect(readdirSync(join(dir, 'desktop', '1.0.0'))).toEqual([])
})

test('a corrupt manifest is logged, refuses publishes over it and is not treated as a first release', async () => {
  const messages: string[] = []
  ota.close()
  ota = await createOta({
    dir,
    publicOrigin: 'https://hub.example.test',
    basePath: '/',
    maxUploadBytes: 1024,
    keepApks: 2,
    keepDesktop: 2,
    log: (message) => messages.push(message),
  })
  const token = readFileSync(join(dir, 'admin-token'), 'utf8').trim()
  mkdirSync(join(dir, 'desktop'), { recursive: true })
  mkdirSync(join(dir, 'apk'), { recursive: true })
  writeFileSync(join(dir, 'desktop', 'darwin-aarch64.latest.json'), '{broken')
  writeFileSync(join(dir, 'apk', 'latest.json'), '{"versionCode":"x"}')
  expect((await call('GET', ARM))?.status).toBe(500)
  expect((await call('PUT', 'ota/admin/desktop/0.2.0', { token, body: 'tar', headers: desktopHeaders('darwin-aarch64') }))?.status).toBe(500)
  expect((await call('PUT', 'ota/admin/apk/5', { token, body: 'apk', headers: { 'x-version-name': '1.0.0' } }))?.status).toBe(500)
  expect(messages).toHaveLength(3)
  expect(readdirSync(join(dir, 'desktop')).filter((name) => name !== 'darwin-aarch64.latest.json')).toEqual([])
  expect(readdirSync(join(dir, 'apk'))).toEqual(['latest.json'])
})
