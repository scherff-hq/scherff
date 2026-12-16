import { afterEach, expect, test } from 'bun:test'
import { createClientKeys } from '../src/server/api/client-keys'
import { call, pairDevice, sites, upSite } from './pair-support'
import { cleanRigs, ulid } from '@scherff/sdk/testing'
import type { Up } from './pair-support'

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

const text = (clientKey?: string) =>
  JSON.stringify({ type: 'userMessage', conversationId: ulid(1), text: 'hello', ...(clientKey === undefined ? {} : { clientKey }) })

function gate(up: Up): () => void {
  let open!: () => void
  const closed = new Promise<void>((resolve) => {
    open = resolve
  })
  up.core.ctx.send = async (intent) => {
    up.core.sent.push(intent)
    await closed
    return up.core.reply(intent)
  }
  return open
}

test('two concurrent requests with one clientKey reach the core once and both get the answer', async () => {
  const up = await upSite()
  const { bearer } = await pairDevice(up)
  const open = gate(up)
  const first = call(up, '/api/intent', { bearer }, { method: 'POST', body: text('k1') })
  const second = call(up, '/api/intent', { bearer }, { method: 'POST', body: text('k1') })
  await Bun.sleep(50)
  open()
  const [a, b] = await Promise.all([first, second])
  expect(await a.json()).toEqual({ ok: true })
  expect(await b.json()).toEqual({ ok: true })
  expect(up.core.sent).toHaveLength(1)
  const third = await call(up, '/api/intent', { bearer }, { method: 'POST', body: text('k1') })
  expect(third.status).toBe(200)
  expect(up.core.sent).toHaveLength(1)
})

test('the core gets the clientKey scoped to the device session and other keys, other sessions and requests without a key are sent separately', async () => {
  const up = await upSite()
  const one = await pairDevice(up, 'One')
  const two = await pairDevice(up, 'Two')
  await call(up, '/api/intent', { bearer: one.bearer }, { method: 'POST', body: text('k1') })
  await call(up, '/api/intent', { bearer: one.bearer }, { method: 'POST', body: text('k2') })
  await call(up, '/api/intent', { bearer: two.bearer }, { method: 'POST', body: text('k1') })
  await call(up, '/api/intent', { bearer: one.bearer }, { method: 'POST', body: text() })
  await call(up, '/api/intent', { bearer: one.bearer }, { method: 'POST', body: text() })
  expect(up.core.sent).toHaveLength(5)
  const keys = up.core.sent.map((intent) => (intent as { clientKey?: string }).clientKey)
  expect(keys.filter((key) => key !== undefined)).toHaveLength(3)
  expect(new Set(keys.filter((key) => key !== undefined)).size).toBe(3)
  expect(keys.every((key) => key === undefined || key.endsWith(':k1') || key.endsWith(':k2'))).toBe(true)
})

test('a clientKey longer than 64 characters is refused and a failed answer is not remembered', async () => {
  const up = await upSite()
  const { bearer } = await pairDevice(up)
  const long = await call(up, '/api/intent', { bearer }, { method: 'POST', body: text('k'.repeat(65)) })
  expect(long.status).toBe(400)
  up.core.reply = () => ({ ok: false, code: 'bad_request' }) as never
  await call(up, '/api/intent', { bearer }, { method: 'POST', body: text('k1') })
  up.core.reply = () => ({ ok: true })
  await call(up, '/api/intent', { bearer }, { method: 'POST', body: text('k1') })
  expect(up.core.sent).toHaveLength(2)
})

test('keys expire after ten minutes and the memory keeps at most 500 of them', async () => {
  let time = 0
  const keys = createClientKeys(() => time)
  let runs = 0
  const run = (key: string) =>
    keys.run('s', key, () => {
      runs++
      return Promise.resolve({ ok: true as const })
    })
  await run('a')
  await run('a')
  expect(runs).toBe(1)
  time += 10 * 60_000 + 1
  await run('a')
  expect(runs).toBe(2)
  for (let i = 0; i < 600; i++) await run(`k${String(i)}`)
  const before = runs
  await run('k599')
  expect(runs).toBe(before)
  await run('k0')
  expect(runs).toBe(before + 1)
})
