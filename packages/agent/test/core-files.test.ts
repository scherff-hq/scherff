import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { FILE_CHUNK_BYTES, FILE_DONE_TIMEOUT_MS, FILE_OFFER_MAX_BYTES, FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import { FILE_NAME_MAX, fromBase64, inboxName, safeFileName, toBase64 } from '../src/index'
import { command, dataOf, done, errorOf, first, ofType, setup, tick } from './support/core'
import { cleanupDirs, shortDir } from './support/sessions'

afterAll(cleanupDirs)

const b64 = (text: string) => Buffer.from(text).toString('base64')

describe('file names', () => {
  test('safeFileName keeps letters, digits, dots and dashes, drops paths and hidden prefixes', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('Screenshot ğüş 2026.png')).toBe('Screenshot_ğüş_2026.png')
    expect(safeFileName('.bashrc')).toBe('bashrc')
    expect(safeFileName('a;rm -rf ~.jpg')).toBe('a_rm_-rf_.jpg')
    expect(safeFileName('')).toBe('file')
    expect(safeFileName('x'.repeat(200) + '.jpeg').length).toBe(FILE_NAME_MAX)
  })

  test('inboxName is time-ordered and unique per random part', () => {
    expect(inboxName('photo.jpg', new Date('2026-11-03T10:20:30Z'), 'ab12')).toBe('20261103-102030-ab12-photo.jpg')
  })

  test('base64 round trip', () => {
    const b = new Uint8Array([0, 1, 254, 255])
    expect(fromBase64(toBase64(b))).toEqual(b)
  })
})

describe('filePut', () => {
  const inbox = () => join(shortDir(), 'inbox')

  test('assembles chunks in order into the inbox and returns the path once done', async () => {
    const inboxDir = inbox()
    const s = setup({ inboxDir })
    expect(dataOf(await command(s, 'filePut', { tag: 'tag-1', transferId: 'x', name: '../a b.jpg', offset: 0, data: b64('he') }))).toEqual({})
    const last = dataOf(await command(s, 'filePut', { tag: 'tag-1', transferId: 'x', name: 'a b.jpg', offset: 2, data: b64('llo'), done: true })) as {
      path: string
    }
    expect(last.path.startsWith(inboxDir)).toBe(true)
    expect(last.path.endsWith('-a_b.jpg')).toBe(true)
    expect(readFileSync(last.path, 'utf8')).toBe('hello')
    expect(statSync(last.path).mode & 0o777).toBe(0o600)
  })

  test('a chunk at the wrong offset fails and removes the partial file; unknown sessions are refused', async () => {
    const inboxDir = inbox()
    const s = setup({ inboxDir })
    await command(s, 'filePut', { tag: 'tag-1', transferId: 'y', name: 'a.txt', offset: 0, data: b64('ab') })
    expect(errorOf(await command(s, 'filePut', { tag: 'tag-1', transferId: 'y', name: 'a.txt', offset: 5, data: 'AA==' }))).toEqual({
      code: 'file_bad_chunk',
      params: { expected: 2, got: 5 },
    })
    expect(readdirSync(inboxDir)).toEqual([])
    expect(errorOf(await command(s, 'filePut', { tag: 'nope', transferId: 'z', name: 'a.txt', offset: 0, data: 'AA==' }))).toEqual({
      code: 'session_not_connected',
      params: { tag: 'nope' },
    })
    expect(errorOf(await command(s, 'filePut', { tag: 'tag-1', transferId: 'unknown', name: 'a.txt', offset: 3, data: 'AA==' })).code).toBe('unknown_transfer')
  })

  test('a file over the put limit fails and is removed', async () => {
    const inboxDir = inbox()
    const s = setup({ inboxDir })
    const chunk = Buffer.alloc(FILE_CHUNK_BYTES).toString('base64')
    let offset = 0
    let code = ''
    for (let i = 0; i < 60 && code === ''; i++) {
      const r = await command(s, 'filePut', { tag: 'tag-1', transferId: 'big', name: 'big.bin', offset, data: chunk })
      if (!r.ok) code = r.error.code
      offset += FILE_CHUNK_BYTES
    }
    expect(code).toBe('file_too_large')
    expect(offset).toBeGreaterThan(FILE_PUT_MAX_BYTES)
    expect(readdirSync(inboxDir)).toEqual([])
  })
})

describe('offerFile', () => {
  const outFile = (text: string, name = 'chart.png') => {
    const file = join(mkdtempSync(join(tmpdir(), 'sch-out-')), name)
    writeFileSync(file, text)
    return file
  }

  test('announces the file, serves chunks and resolves with the hub verdict', async () => {
    const file = outFile('abcdef')
    const { core, hub, received } = setup()
    const result = core.offerFile('tag-1', file, 'look')
    await tick()
    const offer = first(received, 'fileOffer')
    expect(offer).toMatchObject({ tag: 'tag-1', name: 'chart.png', size: 6, caption: 'look' })
    expect(dataOf(await command({ hub, received }, 'fileGet', { fileId: offer.fileId, offset: 2, length: 3 }))).toEqual({ data: b64('cde') })
    done(await command({ hub, received }, 'fileDone', { fileId: offer.fileId, ok: true }))
    expect(await result).toEqual({ ok: true })
  })

  test('the hub verdict can be a failure and an unknown file id is refused', async () => {
    const { core, hub, received } = setup()
    const result = core.offerFile('tag-1', outFile('abc'))
    await tick()
    const offer = first(received, 'fileOffer')
    expect(offer.caption).toBeUndefined()
    done(await command({ hub, received }, 'fileDone', { fileId: offer.fileId, ok: false, error: 'rejected' }))
    expect(await result).toEqual({ ok: false, error: 'internal' })
    expect(errorOf(await command({ hub, received }, 'fileGet', { fileId: offer.fileId, offset: 0, length: 1 })).code).toBe('unknown_transfer')
  })

  test('refuses relative, missing, empty and oversize paths without asking the hub', async () => {
    const { core, received } = setup()
    expect(await core.offerFile('tag-1', 'rel.png')).toEqual({ ok: false, error: 'invalid_command' })
    expect(await core.offerFile('tag-1', '/nope/x.png')).toEqual({ ok: false, error: 'file_unreadable' })
    expect(await core.offerFile('tag-1', join(mkdtempSync(join(tmpdir(), 'sch-out-')), '..'))).toEqual({ ok: false, error: 'file_unreadable' })
    expect(await core.offerFile('tag-1', outFile(''))).toEqual({ ok: false, error: 'file_empty' })
    expect(ofType(received, 'fileOffer')).toEqual([])
    expect(FILE_OFFER_MAX_BYTES).toBeGreaterThan(FILE_PUT_MAX_BYTES)
  })

  test('gives up when the hub never finishes and when it is offline', async () => {
    const { core, clock, pair } = setup()
    const waiting = core.offerFile('tag-1', outFile('abc'))
    await tick()
    clock.advance(FILE_DONE_TIMEOUT_MS)
    expect(await waiting).toEqual({ ok: false, error: 'hub_timeout' })
    pair.agent.close()
    expect(await core.offerFile('tag-1', outFile('abc'))).toEqual({ ok: false, error: 'hub_offline' })
  })
})
