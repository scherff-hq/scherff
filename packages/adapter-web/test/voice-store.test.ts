import { afterEach, expect, test } from 'bun:test'
import { createVoiceStore } from '../src/server/voice/store'
import { cleanRigs, rig } from '@scherff/sdk/testing'

afterEach(cleanRigs)

function storeOf() {
  const rigged = rig()
  let n = 0
  const store = createVoiceStore(rigged.ctx.kv, () => `s${String(++n)}`)
  return { store, kv: rigged.ctx.kv }
}

test('view masks key to last 4', async () => {
  const { store } = storeOf()
  await store.add({ label: 'one', url: 'https://example.test', apiKey: 'secret-abcd1234' })
  await store.add({ label: 'two', url: 'https://example.test/two' })
  const view = await store.view()
  expect(view.servers.map((s) => s.keyHint)).toEqual(['••••1234', null])
})

test('view never contains apiKey field', async () => {
  const { store } = storeOf()
  await store.add({ label: 'one', url: 'https://example.test', apiKey: 'secret-abcd1234' })
  expect(JSON.stringify(await store.view())).not.toContain('apiKey')
  expect(JSON.stringify(await store.view())).not.toContain('secret')
  expect((await store.servers())[0]?.apiKey).toBe('secret-abcd1234')
})

test('order patch reorders and ignores unknown ids', async () => {
  const { store } = storeOf()
  await store.add({ label: 'a', url: 'https://example.test/a' })
  await store.add({ label: 'b', url: 'https://example.test/b' })
  await store.add({ label: 'c', url: 'https://example.test/c' })
  const view = await store.patch({ order: ['s3', 'nope', 's1'] })
  expect(view.servers.map((s) => s.id)).toEqual(['s3', 's1', 's2'])
})

test('remove keeps others', async () => {
  const { store } = storeOf()
  await store.add({ label: 'a', url: 'https://example.test/a' })
  await store.add({ label: 'b', url: 'https://example.test/b' })
  const view = await store.remove('s1')
  expect(view.servers.map((s) => s.id)).toEqual(['s2'])
  expect(await store.enabled()).toBe(true)
  await store.remove('s2')
  expect(await store.enabled()).toBe(false)
})

test('corrupt kv value falls back to defaults', async () => {
  const { store, kv } = storeOf()
  await kv.put('voice:config', { servers: 'broken' })
  expect(await store.view()).toEqual({ servers: [], language: 'auto', prompt: '' })
  expect(await store.enabled()).toBe(false)
})

test('add rejects invalid input and patch sets language and prompt', async () => {
  const { store } = storeOf()
  let failed = false
  try {
    await store.add({ label: '', url: 'ftp://example.test' })
  } catch {
    failed = true
  }
  expect(failed).toBe(true)
  const view = await store.patch({ language: 'tr', prompt: 'hello' })
  expect(view.language).toBe('tr')
  expect(view.prompt).toBe('hello')
})
