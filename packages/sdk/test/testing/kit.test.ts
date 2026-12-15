import { afterEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanRigs, conversation, fakeCore, message, memoryRefs, rejection, rig, ulid } from '../../src/testing'

afterEach(cleanRigs)

const SRC = join(import.meta.dir, '..', '..', 'src')

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'testing' ? [] : sources(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

test('memory refs replace an external id that moved to another core id', async () => {
  const refs = memoryRefs()
  await refs.put('message', ulid(1), 'ext-1')
  await refs.put('message', ulid(2), 'ext-1')
  expect(await refs.core('message', 'ext-1')).toBe(ulid(2))
  expect(await refs.external('message', ulid(1))).toBeUndefined()
  expect(await refs.external('message', ulid(2))).toBe('ext-1')
})

test('memory refs replace the external id of a core id and keep kinds apart', async () => {
  const refs = memoryRefs()
  await refs.put('message', ulid(1), 'a')
  await refs.put('file', ulid(1), 'f')
  await refs.put('message', ulid(1), 'b')
  expect(await refs.external('message', ulid(1))).toBe('b')
  expect(await refs.core('message', 'a')).toBeUndefined()
  expect(await refs.external('file', ulid(1))).toBe('f')
  await refs.drop('message', ulid(1))
  expect(await refs.core('message', 'b')).toBeUndefined()
  expect(await refs.external('file', ulid(1))).toBe('f')
})

test('the fake core replays its log to a late subscriber and forwards new events live', async () => {
  const core = fakeCore()
  core.emit({ type: 'conversation.opened', conversation: conversation(1) })
  const seen: number[] = []
  core.ctx.subscribe(0, (event) => {
    seen.push(event.seq)
  })
  await Bun.sleep(10)
  core.emit({ type: 'conversation.opened', conversation: conversation(2) })
  expect(seen).toEqual([1, 2])
  expect(await core.ctx.lastSeq()).toBe(2)
})

test('the fake core answers a subscriber behind the floor with a resync', async () => {
  const core = fakeCore()
  core.floor = 10
  const types: string[] = []
  core.ctx.subscribe(3, (event) => {
    types.push(event.type)
  })
  await Bun.sleep(10)
  expect(types).toEqual(['resync'])
})

test('the fake core records intents and answers with the configured reply', async () => {
  const core = fakeCore()
  core.reply = () => ({ ok: false, code: 'refused' })
  const result = await core.ctx.send({ type: 'userMessage', conversationId: ulid(1), text: 'hi' })
  expect(result).toEqual({ ok: false, code: 'refused' })
  expect(core.sent).toHaveLength(1)
})

test('the fake core pages messages and serves files and the dashboard', async () => {
  const core = fakeCore()
  core.messages = [message(1, ulid(9)), message(2, ulid(9)), message(3, ulid(8))]
  expect((await core.ctx.messages(ulid(9))).map((m) => m.id)).toEqual([ulid(1), ulid(2)])
  expect((await core.ctx.messages(ulid(9), { limit: 1 })).map((m) => m.id)).toEqual([ulid(2)])
  expect(await core.ctx.dashboard()).toEqual(core.dashboard)
  core.files.set(ulid(5), { name: 'a', mime: 'text/plain', bytes: Uint8Array.of(1) })
  expect((await core.ctx.files.read(ulid(5)))?.name).toBe('a')
})

test('the rig has a private data directory, a working kv and a log that is collected', async () => {
  const rigged = rig()
  expect(existsSync(rigged.dataDir)).toBe(true)
  await rigged.ctx.kv.put('a:1', { n: 1 })
  await rigged.ctx.kv.put('b:1', { n: 2 })
  expect(await rigged.ctx.kv.list('a:')).toEqual([{ key: 'a:1', value: { n: 1 } }])
  rigged.ctx.log({ level: 'info', message: 'x' })
  expect(rigged.logged).toEqual([{ level: 'info', message: 'x' }])
  expect(rigged.dataDir.startsWith('/tmp/sh-')).toBe(true)
  const dir = rigged.dataDir
  cleanRigs()
  expect(existsSync(dir)).toBe(false)
})

test('rejection returns the error of a rejected promise and fails on a resolved one', async () => {
  expect((await rejection(Promise.reject(new Error('boom')))).message).toBe('boom')
  expect((await rejection(rejection(Promise.resolve(1)))).message).toBe('expected a rejection')
})

test('the testing kit is not reachable from the sdk root or the browser entry', () => {
  for (const entry of ['index.ts', 'browser.ts']) expect(readFileSync(join(SRC, entry), 'utf8')).not.toContain('testing')
  for (const file of sources(SRC)) expect(readFileSync(file, 'utf8')).not.toMatch(/from '(\.\.?\/)+testing/)
})

test('the package exposes the kit only under ./testing', () => {
  const pkg: unknown = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8'))
  const exportsField = (pkg as { exports: Record<string, string> }).exports
  expect(exportsField['./testing']).toBe('./src/testing/index.ts')
  expect(exportsField['.']).not.toContain('testing')
})
