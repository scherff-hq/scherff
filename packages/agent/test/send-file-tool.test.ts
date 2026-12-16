import { mkdtempSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { FILE_OFFER_MAX_BYTES } from '@scherff/protocol'
import { bridgeTools, callSendFileTool, handoffTools, postSendFile, sendFileTool } from '../src/index'
import { setup } from './support/core'
import { baseEvents, postJson, setupApi, stopApis } from './support/local'
import { cleanupDirs, tempDir } from './support/sessions'

afterEach(stopApis)
afterAll(cleanupDirs)

const outFile = (size: number) => {
  const file = join(mkdtempSync(join(tmpdir(), 'sch-sf-')), 'a.png')
  writeFileSync(file, '')
  truncateSync(file, size)
  return file
}

describe('send_file tool listing', () => {
  test('the bridge and the shared server list the same definition', () => {
    expect(bridgeTools).toContain(sendFileTool)
    expect(handoffTools('t1')).toContain(sendFileTool)
    expect(handoffTools(undefined)).toEqual([])
  })
})

describe('callSendFileTool', () => {
  test('reports success and failure text and requires a path', async () => {
    expect(await callSendFileTool(() => Promise.resolve({ ok: true }), { path: '/a' })).toEqual({ content: [{ type: 'text', text: 'sent' }] })
    expect(await callSendFileTool(() => Promise.resolve({ ok: false, error: 'file_unreadable' }), { path: '/a' })).toEqual({
      content: [{ type: 'text', text: 'not sent: file_unreadable' }],
      isError: true,
    })
    expect((await callSendFileTool(() => Promise.resolve({ ok: true }), {})).isError).toBe(true)
  })
})

describe('POST /send_file', () => {
  test('a bad body returns 400', async () => {
    const { endpoint } = await setupApi()
    expect((await postJson(endpoint, '/send_file', { tag: 't1' })).status).toBe(400)
    expect((await postJson(endpoint, '/send_file', { path: '/a' })).status).toBe(400)
    expect((await postJson(endpoint, '/send_file', { tag: 't1', path: '/a', extra: 1 })).status).toBe(400)
  })

  test('reaches onSendFile with the tag, path and caption', async () => {
    const seen: unknown[] = []
    const { endpoint } = await setupApi({
      onSendFile: (tag, path, caption) => {
        seen.push([tag, path, caption])
        return Promise.resolve({ ok: true })
      },
    })
    const r = await postJson(endpoint, '/send_file', { tag: 't1', path: '/x/a.png', caption: 'c' })
    expect(await r.json()).toEqual({ ok: true })
    expect(seen).toEqual([['t1', '/x/a.png', 'c']])
    expect(await postSendFile(endpoint.socketPath, 't1', '/x/b.png')).toEqual({ ok: true })
    expect(seen[1]).toEqual(['t1', '/x/b.png', undefined])
  })

  test('without a handler or with a throwing handler it fails with a code', async () => {
    const bare = await setupApi()
    expect(await (await postJson(bare.endpoint, '/send_file', { tag: 't1', path: '/a' })).json()).toEqual({ ok: false, error: 'not_implemented' })
    const failing = await setupApi(baseEvents({ onSendFile: () => Promise.reject(new Error('boom')) }))
    expect(await (await postJson(failing.endpoint, '/send_file', { tag: 't1', path: '/a' })).json()).toEqual({ ok: false, error: 'internal' })
  })

  test('an older daemon that has no /send_file route is reported as not_implemented', async () => {
    const socketPath = join(tempDir(), 'old.sock')
    const server = Bun.serve({ unix: socketPath, fetch: () => new Response('not found', { status: 404 }) })
    try {
      expect(await postSendFile(socketPath, 't1', '/x/b.png')).toEqual({ ok: false, error: 'not_implemented' })
    } finally {
      await server.stop(true)
    }
  })

  test('with the real file service it refuses relative, missing and oversize files', async () => {
    const { core } = setup()
    const { endpoint } = await setupApi({ onSendFile: (tag, path, caption) => core.offerFile(tag, path, caption) })
    const send = async (path: string): Promise<unknown> => {
      const r = await postJson(endpoint, '/send_file', { tag: 't1', path })
      return r.json() as Promise<unknown>
    }
    expect(await send('rel.png')).toEqual({ ok: false, error: 'invalid_command' })
    expect(await send('/nope/x.png')).toEqual({ ok: false, error: 'file_unreadable' })
    expect(await send(outFile(FILE_OFFER_MAX_BYTES + 1))).toEqual({ ok: false, error: 'file_too_large' })
  })
})
