import { afterEach, expect, test } from 'bun:test'
import { bootSchema, prefsSchema } from '@scherff/client/schemas'
import { openSocket, ORIGIN, settle, startSite } from './api-support'
import type { Site } from './api-support'
import { signedIn } from './support'
import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'

const sites: Site[] = []

afterEach(async () => {
  for (const site of sites.splice(0)) await site.stop()
  cleanRigs()
})

async function up(extra: Record<string, unknown> = {}) {
  const core = fakeCore()
  core.conversations = [conversation(1, { title: 'Demo' })]
  core.rigged.logged.length = 0
  const site = await startSite(core, extra)
  sites.push(site)
  await settle(core)
  await Bun.sleep(20)
  return { core, site, cookie: await signedIn(site.base, core.rigged) }
}

const reply = (n: number, text: string) => ({ ...message(n, ulid(1), text), author: { kind: 'session' as const }, createdAt: Date.now() })

test('a new agent reply is pushed to open sockets and is in the next boot', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie)
  core.emit({ type: 'message.created', message: reply(10, 'Done') })
  await client.waitFor(2)
  const frame = client.frames.find((item) => (item as { kind: string }).kind === 'notification') as { notification: Record<string, unknown> }
  expect(frame.notification).toMatchObject({ kind: 'reply', conversationId: ulid(1), title: 'Demo', preview: 'Done', messageId: ulid(10) })
  const boot = bootSchema.parse(await (await fetch(`${site.base}/api/boot`, { headers: { cookie } })).json())
  expect(boot.notifications.map((item) => item.messageId)).toEqual([ulid(10)])
  client.ws.close()
})

test('the notifications switch is saved in the preferences and reaches sockets without stopping the list', async () => {
  const { core, site, cookie } = await up()
  const client = await openSocket(site, cookie)
  const response = await fetch(`${site.base}/api/prefs`, {
    method: 'POST',
    headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ notificationsEnabled: false }),
  })
  expect(prefsSchema.parse(await response.json()).notificationsEnabled).toBe(false)
  core.emit({ type: 'message.created', message: reply(10, 'Still listed') })
  await client.waitFor(3)
  const kinds = client.frames.map((item) => (item as { kind: string }).kind)
  expect(kinds).toContain('prefs')
  expect(kinds).toContain('notification')
  const boot = bootSchema.parse(await (await fetch(`${site.base}/api/boot`, { headers: { cookie } })).json())
  expect(boot.prefs.notificationsEnabled).toBe(false)
  expect(boot.notifications).toHaveLength(1)
  client.ws.close()
})

test('the retention days and the delay come from the options', async () => {
  const { parseOptions } = await import('../src/options')
  expect(parseOptions({ publicOrigin: 'https://panel.example.test' })).toMatchObject({ notificationRetentionDays: 30, notificationDelaySeconds: 8 })
  expect(parseOptions({ publicOrigin: 'https://panel.example.test', notificationRetentionDays: 7, notificationDelaySeconds: 5 })).toMatchObject({
    notificationRetentionDays: 7,
    notificationDelaySeconds: 5,
  })
})
