import { afterEach, expect, test } from 'bun:test'
import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import { ORIGIN, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, fakeCore, ulid } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up() {
  const core = fakeCore()
  const site = await startSite(core)
  sites.push(site)
  await settle(core)
  return { core, site, cookie: await signedIn(site.base, core.rigged) }
}

function upload(site: Site, cookie: string, form: FormData, origin: string = ORIGIN): Promise<Response> {
  return fetch(`${site.base}/api/files`, { method: 'POST', headers: { cookie, origin }, body: form })
}

function formOf(fields: Record<string, string>, file?: File): FormData {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.set(key, value)
  if (file !== undefined) form.set('file', file)
  return form
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

test('an upload becomes an uploadFile intent with the original name, the caption clipped to 1024 and the image flag', async () => {
  const { core, site, cookie } = await up()
  const caption = 'c'.repeat(1500)
  const response = await upload(site, cookie, formOf({ conversation: ulid(1), caption, image: 'true' }, new File([PNG], 'shot (1).png', { type: 'image/png' })))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ ok: true })
  const [intent] = core.sent
  expect(intent?.type).toBe('uploadFile')
  if (intent?.type !== 'uploadFile') throw new Error('wrong intent')
  expect(intent.name).toBe('shot (1).png')
  expect(intent.caption).toBe('c'.repeat(1024))
  expect(intent.image).toBe(true)
  expect(intent.conversationId).toBe(ulid(1))
  expect([...intent.bytes]).toEqual([...PNG])
})

test('an upload without a caption or the image field defaults to a plain file', async () => {
  const { core, site, cookie } = await up()
  await upload(site, cookie, formOf({ conversation: ulid(1) }, new File([new Uint8Array([1])], 'a.txt')))
  const [intent] = core.sent
  if (intent?.type !== 'uploadFile') throw new Error('wrong intent')
  expect(intent.image).toBe(false)
  expect(intent.caption).toBeUndefined()
})

test('an upload over the limit is refused before the context sees it', async () => {
  const { core, site, cookie } = await up()
  const big = new File([new Uint8Array(FILE_PUT_MAX_BYTES + 1)], 'big.bin')
  const response = await upload(site, cookie, formOf({ conversation: ulid(1) }, big))
  expect(response.status).toBe(413)
  expect(await response.json()).toEqual({ code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } })
  const huge = new File([new Uint8Array(FILE_PUT_MAX_BYTES + 2 * 1024 * 1024)], 'huge.bin')
  const refused = await upload(site, cookie, formOf({ conversation: ulid(1) }, huge))
  expect(refused.status).toBe(413)
  expect(core.sent).toEqual([])
})

test('uploads without a file, a conversation or multipart are bad requests; a foreign origin is 403', async () => {
  const { core, site, cookie } = await up()
  expect((await upload(site, cookie, formOf({ conversation: ulid(1) }))).status).toBe(400)
  expect((await upload(site, cookie, formOf({ conversation: 'x' }, new File([PNG], 'a.png')))).status).toBe(400)
  expect((await upload(site, cookie, formOf({ conversation: ulid(1) }, new File([PNG], 'a.png')), 'https://evil.test')).status).toBe(403)
  expect(core.sent).toEqual([])
})

test('a core refusal of the upload is passed through', async () => {
  const { core, site, cookie } = await up()
  core.reply = () => ({ ok: false, code: 'action_stale' })
  const response = await upload(site, cookie, formOf({ conversation: ulid(1) }, new File([PNG], 'a.png')))
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ ok: false, code: 'action_stale' })
})

test('only sniffed raster images are served inline', async () => {
  const { core, site, cookie } = await up()
  core.files.set(ulid(10), { name: 'looks-like.html', mime: 'text/html', bytes: PNG })
  core.files.set(ulid(11), { name: 'photo.png', mime: 'text/html', bytes: new TextEncoder().encode('<script>alert(1)</script>') })
  core.files.set(ulid(12), { name: 'vector.svg', mime: 'image/svg+xml', bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') })
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])
  const gif = new TextEncoder().encode('GIF89a....')
  const webp = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')
  core.files.set(ulid(13), { name: 'a', mime: 'application/octet-stream', bytes: jpeg })
  core.files.set(ulid(14), { name: 'b', mime: 'application/octet-stream', bytes: gif })
  core.files.set(ulid(15), { name: 'c', mime: 'application/octet-stream', bytes: webp })

  const png = await fetch(`${site.base}/api/files/${ulid(10)}`, { headers: { cookie } })
  expect(png.headers.get('content-type')).toBe('image/png')
  expect(png.headers.get('content-disposition')).toContain('inline')
  expect(png.headers.get('x-content-type-options')).toBe('nosniff')
  expect(png.headers.get('content-security-policy')).toContain("default-src 'none'")
  expect([...new Uint8Array(await png.arrayBuffer())]).toEqual([...PNG])

  for (const [id, type] of [
    [13, 'image/jpeg'],
    [14, 'image/gif'],
    [15, 'image/webp'],
  ] as const) {
    const response = await fetch(`${site.base}/api/files/${ulid(id)}`, { headers: { cookie } })
    expect(response.headers.get('content-type')).toBe(type)
    expect(response.headers.get('content-disposition')).toStartWith('inline')
  }

  for (const id of [11, 12]) {
    const response = await fetch(`${site.base}/api/files/${ulid(id)}`, { headers: { cookie } })
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('content-disposition')).toStartWith('attachment')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  }
})

test('downloads carry an RFC 5987 file name and unknown files are 404', async () => {
  const { core, site, cookie } = await up()
  core.files.set(ulid(10), { name: 'rapor "özet".pdf', mime: 'application/pdf', bytes: new Uint8Array([1]) })
  const response = await fetch(`${site.base}/api/files/${ulid(10)}`, { headers: { cookie } })
  expect(response.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''rapor%20%22%C3%B6zet%22.pdf`)
  expect((await fetch(`${site.base}/api/files/${ulid(77)}`, { headers: { cookie } })).status).toBe(404)
  expect((await fetch(`${site.base}/api/files/not-an-id`, { headers: { cookie } })).status).toBe(404)
})

test('video and audio are served inline with their type and answer byte ranges so players can seek', async () => {
  const { core, site, cookie } = await up()
  const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  core.files.set(ulid(20), { name: 'clip.mp4', mime: 'video/mp4', bytes })
  core.files.set(ulid(21), { name: 'page.html', mime: 'text/html', bytes })
  core.files.set(ulid(22), { name: 'clip.avi', mime: 'video/x-msvideo', bytes })
  const get = (id: number, range?: string) => fetch(`${site.base}/api/files/${ulid(id)}`, { headers: { cookie, ...(range === undefined ? {} : { range }) } })
  expect((await fetch(`${site.base}/api/files/${ulid(20)}`, { headers: { range: 'bytes=0-1' } })).status).toBe(401)
  const whole = await get(20)
  expect(whole.status).toBe(200)
  expect(whole.headers.get('content-type')).toBe('video/mp4')
  expect(whole.headers.get('content-disposition')).toStartWith('inline')
  expect(whole.headers.get('accept-ranges')).toBe('bytes')
  expect(whole.headers.get('x-content-type-options')).toBe('nosniff')
  const middle = await get(20, 'bytes=2-4')
  expect(middle.status).toBe(206)
  expect(middle.headers.get('content-range')).toBe('bytes 2-4/10')
  expect([...new Uint8Array(await middle.arrayBuffer())]).toEqual([2, 3, 4])
  const open = await get(20, 'bytes=7-')
  expect(open.headers.get('content-range')).toBe('bytes 7-9/10')
  const tail = await get(20, 'bytes=-3')
  expect(tail.headers.get('content-range')).toBe('bytes 7-9/10')
  const longTail = await get(20, 'bytes=-20')
  expect(longTail.headers.get('content-range')).toBe('bytes 0-9/10')
  const clipped = await get(20, 'bytes=8-99')
  expect(clipped.headers.get('content-range')).toBe('bytes 8-9/10')
  for (const bad of ['bytes=10-', 'bytes=5-2', 'bytes=-', 'bytes=-0', 'items=1-2']) {
    const refused = await get(20, bad)
    expect(refused.status).toBe(416)
    expect(refused.headers.get('content-range')).toBe('bytes */10')
  }
  const page = await get(21, 'bytes=0-1')
  expect(page.status).toBe(200)
  expect(page.headers.get('content-type')).toBe('application/octet-stream')
  expect(page.headers.get('content-disposition')).toStartWith('attachment')
  const unplayable = await get(22)
  expect(unplayable.headers.get('content-type')).toBe('application/octet-stream')
  expect(unplayable.headers.get('content-disposition')).toStartWith('attachment')
})

test('a video poster is served as an inline jpeg and anything else under a file id is 404', async () => {
  const { core, site, cookie } = await up()
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2])
  core.files.set(ulid(30), { name: 'clip.mp4', mime: 'video/mp4', bytes: new Uint8Array([1]) })
  core.posters.set(ulid(30), jpeg)
  core.files.set(ulid(31), { name: 'clip2.mp4', mime: 'video/mp4', bytes: new Uint8Array([1]) })
  core.files.set(ulid(32), { name: 'a.txt', mime: 'text/plain', bytes: new Uint8Array([1]) })
  const get = (path: string, headers: Record<string, string> = { cookie }) => fetch(`${site.base}/api/files/${path}`, { headers })
  const poster = await get(`${ulid(30)}/poster`)
  expect(poster.status).toBe(200)
  expect(poster.headers.get('content-type')).toBe('image/jpeg')
  expect(poster.headers.get('content-disposition')).toBe('inline')
  expect(poster.headers.get('x-content-type-options')).toBe('nosniff')
  expect(poster.headers.get('content-security-policy')).toContain("default-src 'none'")
  expect(poster.headers.get('cache-control')).toBe('private, no-store')
  expect([...new Uint8Array(await poster.arrayBuffer())]).toEqual([...jpeg])
  expect((await get(`${ulid(31)}/poster`)).status).toBe(404)
  expect((await get(`${ulid(32)}/poster`)).status).toBe(404)
  expect((await get(`${ulid(77)}/poster`)).status).toBe(404)
  expect((await get(`${ulid(30)}/other`)).status).toBe(404)
  expect((await get(`${ulid(30)}/poster/x`)).status).toBe(404)
  expect((await get('not-an-id/poster')).status).toBe(404)
  expect((await get(`${ulid(30)}/poster`, {})).status).toBe(401)
  expect((await get(ulid(30))).headers.get('content-type')).toBe('video/mp4')
})

test('a staged file is stored under its name and answered as a reference, and sendFiles passes on as one intent with a clipped caption', async () => {
  const { core, site, cookie } = await up()
  const stage = (form: FormData) => fetch(`${site.base}/api/files/stage`, { method: 'POST', headers: { cookie, origin: ORIGIN }, body: form })
  const staged = await stage(formOf({}, new File([PNG], 'shot.png', { type: 'image/png' })))
  const { file } = (await staged.json()) as { file: { fileId: string; name: string; size: number } }
  expect(file).toMatchObject({ name: 'shot.png', size: PNG.length })
  expect([...(core.files.get(file.fileId)?.bytes ?? [])]).toEqual([...PNG])
  expect(core.sent).toEqual([])
  const sent = await fetch(`${site.base}/api/intent`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'sendFiles', conversationId: ulid(1), fileIds: [file.fileId], caption: 'c'.repeat(1500) }),
  })
  expect(sent.status).toBe(200)
  expect(core.sent).toEqual([{ type: 'sendFiles', conversationId: ulid(1), fileIds: [file.fileId], caption: 'c'.repeat(1024) }])
  expect((await stage(formOf({}))).status).toBe(400)
  expect((await stage(formOf({}, new File([new Uint8Array(FILE_PUT_MAX_BYTES + 1)], 'big.bin')))).status).toBe(413)
  expect(
    (await fetch(`${site.base}/api/files/stage`, { method: 'POST', headers: { origin: ORIGIN }, body: formOf({}, new File([PNG], 'a.png')) })).status,
  ).toBe(401)
})
