import { afterEach, expect, test } from 'bun:test'
import { API_HEADER, API_VERSION, READ_TICK_API } from '@scherff/client/schemas'
import { openSocket, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, conversation, fakeCore, message as sample, ulid } from '@scherff/sdk/testing'
import type { Message } from '@scherff/sdk'

const message = (n: number, conversationId: string, delivery: Message['delivery']): Message => ({ ...sample(n, conversationId), delivery })

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up(prepare: (core: ReturnType<typeof fakeCore>) => void = () => undefined) {
  const core = fakeCore()
  prepare(core)
  const site = await startSite(core)
  sites.push(site)
  await settle(core)
  await Bun.sleep(20)
  return { core, site, cookie: await signedIn(site.base, core.rigged) }
}

const seed = (core: ReturnType<typeof fakeCore>) => {
  core.conversations = [conversation(1)]
  core.messages.push(message(5, ulid(1), 'read'))
}

const asked = (site: Site, path: string, cookie: string, api?: number) =>
  fetch(`${site.base}${path}`, { headers: { cookie, ...(api === undefined ? {} : { [API_HEADER]: String(api) }) } })

const deliveries = async (response: Response, key: 'lastMessages' | 'messages'): Promise<unknown[]> =>
  ((await response.json()) as Record<string, { delivery?: string }[]>)[key]?.map((m) => m.delivery) ?? []

const OLD_CLIENT_API_VERSION = 1

const announced = async (site: Site, cookie: string, api?: number): Promise<number> =>
  ((await (await asked(site, '/api/boot', cookie, api)).json()) as { apiVersion: number }).apiVersion

test('the announced api version stays at the one installed apps know and the read tick capability is separate', () => {
  expect(API_VERSION).toBe(OLD_CLIENT_API_VERSION)
  expect(READ_TICK_API).toBeGreaterThan(API_VERSION)
})

test('a hub never announces a version an installed app would call outdated, whatever the client declares', async () => {
  const { site, cookie } = await up(seed)
  for (const api of [undefined, 1, READ_TICK_API, 3]) expect(await announced(site, cookie, api)).toBeLessThanOrEqual(OLD_CLIENT_API_VERSION)
})

test('a client from this branch compares the announced version with the same number and is not outdated by this hub', async () => {
  const { site, cookie } = await up(seed)
  expect((await announced(site, cookie, READ_TICK_API)) > API_VERSION).toBe(false)
})

test('boot and message pages show read only to clients that declare it and delivered to older or silent ones', async () => {
  const { site, cookie } = await up(seed)
  const page = `/api/messages?conversation=${ulid(1)}`
  expect(await deliveries(await asked(site, '/api/boot', cookie), 'lastMessages')).toEqual(['delivered'])
  expect(await deliveries(await asked(site, '/api/boot', cookie, 1), 'lastMessages')).toEqual(['delivered'])
  expect(await deliveries(await asked(site, '/api/boot', cookie, READ_TICK_API), 'lastMessages')).toEqual(['read'])
  expect(await deliveries(await asked(site, '/api/boot', cookie, 3), 'lastMessages')).toEqual(['read'])
  expect(await deliveries(await asked(site, page, cookie), 'messages')).toEqual(['delivered'])
  expect(await deliveries(await asked(site, page, cookie, 1), 'messages')).toEqual(['delivered'])
  expect(await deliveries(await asked(site, page, cookie, READ_TICK_API), 'messages')).toEqual(['read'])
})

test('a garbled version header counts as an old client', async () => {
  const { site, cookie } = await up(seed)
  for (const bad of ['abc', '-2', '2.5', '']) {
    const response = await fetch(`${site.base}/api/boot`, { headers: { cookie, [API_HEADER]: bad } })
    expect(await deliveries(response, 'lastMessages')).toEqual(['delivered'])
  }
})

const eventDelivery = (frame: unknown): string | undefined => (frame as { event: { message?: { delivery?: string } } }).event.message?.delivery

test('live message events carry read only for sockets that declare the version', async () => {
  const { core, site, cookie } = await up((c) => {
    c.conversations = [conversation(1)]
  })
  const old = await openSocket(site, cookie)
  const old1 = await openSocket(site, cookie, '?api=1')
  const current = await openSocket(site, cookie, `?api=${String(READ_TICK_API)}`)
  core.emit({ type: 'message.created', message: message(5, ulid(1), 'delivered') })
  core.emit({ type: 'message.updated', message: message(5, ulid(1), 'read') })
  await Promise.all([old.waitFor(2), old1.waitFor(2), current.waitFor(2)])
  expect(old.frames.map(eventDelivery)).toEqual(['delivered', 'delivered'])
  expect(old1.frames.map(eventDelivery)).toEqual(['delivered', 'delivered'])
  expect(current.frames.map(eventDelivery)).toEqual(['delivered', 'read'])
})

test('replayed events follow the same rule per socket', async () => {
  const { site, cookie } = await up((c) => {
    c.conversations = [conversation(1)]
    c.emit({ type: 'message.created', message: message(5, ulid(1), 'delivered') })
    c.emit({ type: 'message.updated', message: message(5, ulid(1), 'read') })
  })
  const old = await openSocket(site, cookie, '?since=0')
  const current = await openSocket(site, cookie, `?since=0&api=${String(READ_TICK_API)}`)
  await Promise.all([old.waitFor(2), current.waitFor(2)])
  expect(old.frames.map(eventDelivery)).toEqual(['delivered', 'delivered'])
  expect(current.frames.map(eventDelivery)).toEqual(['delivered', 'read'])
})
