import { expect } from 'bun:test'
import { rejection } from '../support/helpers'
import { eachStore } from '../support/stores'

eachStore('kv namespaces never cross adapters', async (env) => {
  const store = await env.open()
  const web = store.kv('web')
  const other = store.kv('other')
  await web.put('prefs', { a: 1 })
  expect(await other.get('prefs')).toBeUndefined()
  await other.put('prefs', 'x')
  expect(await web.get('prefs')).toEqual({ a: 1 })
  await other.delete('prefs')
  expect(await web.get('prefs')).toEqual({ a: 1 })
  expect(await other.list('')).toEqual([])
})

eachStore('kv values round trip with the same types and put overwrites', async (env) => {
  const kv = (await env.open()).kv('web')
  const values: unknown[] = [null, true, 0, -1.5, 'text', 'ünï "q" \\ \n', [1, 'a', null], { nested: { list: [true, { x: 1 }] }, flag: false }]
  for (const [i, value] of values.entries()) {
    await kv.put(`k${String(i)}`, value)
    expect(await kv.get(`k${String(i)}`)).toEqual(value)
  }
  await kv.put('k0', 'replaced')
  expect(await kv.get('k0')).toBe('replaced')
  await kv.delete('k0')
  expect(await kv.get('k0')).toBeUndefined()
  await kv.delete('missing')
})

eachStore('kv list returns only the prefix, sorted by key, treating wildcard characters literally', async (env) => {
  const kv = (await env.open()).kv('web')
  await kv.put('session:b', 2)
  await kv.put('session:a', 1)
  await kv.put('sessions', 9)
  await kv.put('sess%ion:z', 3)
  await kv.put('link:a', 4)
  expect(await kv.list('session:')).toEqual([
    { key: 'session:a', value: 1 },
    { key: 'session:b', value: 2 },
  ])
  expect(await kv.list('sess%')).toEqual([{ key: 'sess%ion:z', value: 3 }])
  expect((await kv.list('')).map((e) => e.key)).toEqual(['link:a', 'sess%ion:z', 'session:a', 'session:b', 'sessions'])
})

eachStore('kv refuses an oversize or empty key, an oversize value and a value that is not JSON', async (env) => {
  const kv = (await env.open()).kv('web')
  await kv.put('k'.repeat(200), 1)
  expect((await rejection(kv.put('k'.repeat(201), 1))).message).toContain('key')
  expect((await rejection(kv.put('', 1))).message).toContain('key')
  await kv.put('big', 'x'.repeat(256 * 1024 - 2))
  expect((await rejection(kv.put('big2', 'x'.repeat(256 * 1024)))).message).toContain('value')
  expect(await kv.get('big2')).toBeUndefined()
  expect((await rejection(kv.put('u', undefined))).message).toContain('value')
})

eachStore('kv survives reopening the store', async (env) => {
  const first = await env.open()
  await first.kv('web').put('keep', { n: 1 })
  await first.close()
  const second = await env.open()
  expect(await second.kv('web').get('keep')).toEqual({ n: 1 })
})
