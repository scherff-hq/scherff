import { afterEach, expect, test } from 'bun:test'
import { rig, cleanRigs } from '@scherff/sdk/testing'
import type { Rig } from '@scherff/sdk/testing'
import { createBotApi } from '../src/bot/api'
import { startPolling } from '../src/bot/polling'
import type { Polling } from '../src/bot/polling'
import { FAKE_TOKEN, fakeBot, waitFor } from './support/fake-bot'
import type { FakeBot } from './support/fake-bot'
import type { TelegramUpdate } from '../src/bot/api'

const bots: FakeBot[] = []
const running: Polling[] = []

afterEach(async () => {
  for (const polling of running.splice(0)) await polling.stop()
  for (const bot of bots.splice(0)) await bot.stop()
  cleanRigs()
})

interface Harness {
  bot: FakeBot
  rigged: Rig
  delays: number[]
  seen: TelegramUpdate[]
  start(onUpdate?: (update: TelegramUpdate) => Promise<void>): Polling
}

function harness(): Harness {
  const bot = fakeBot()
  bots.push(bot)
  const rigged = rig()
  const delays: number[] = []
  const seen: TelegramUpdate[] = []
  const api = createBotApi({ token: FAKE_TOKEN, apiBase: bot.url })
  return {
    bot,
    rigged,
    delays,
    seen,
    start(onUpdate) {
      const polling = startPolling(
        api,
        rigged.ctx.kv,
        onUpdate ??
          ((update) => {
            seen.push(update)
            return Promise.resolve()
          }),
        (entry) => {
          rigged.ctx.log(entry)
        },
        {
          pollSeconds: 1,
          sleep: (ms) => {
            delays.push(ms)
            return Bun.sleep(1)
          },
        },
      )
      running.push(polling)
      return polling
    },
  }
}

const down = { status: 502, description: 'Bad Gateway' }

test('polling asks for the three update kinds and clears the command menu on start', async () => {
  const h = harness()
  h.start()
  await waitFor(() => h.bot.of('getUpdates').length > 0 && h.bot.of('setMyCommands').length > 0, 'first poll')
  expect(h.bot.of('getUpdates')[0]?.params.allowed_updates).toEqual(['message', 'edited_message', 'callback_query'])
  expect(h.bot.of('setMyCommands')[0]?.params).toEqual({ commands: [] })
  expect(h.bot.of('deleteWebhook')).toHaveLength(1)
})

test('updates are handed over in order and the next offset is stored', async () => {
  const h = harness()
  h.bot.push({ message: { text: 'a' } }, { message: { text: 'b' } })
  h.start()
  await waitFor(() => h.seen.length === 2, 'two updates')
  expect(h.seen.map((update) => update.update_id)).toEqual([101, 102])
  await waitFor(() => h.rigged.store.get('offset') === 103, 'offset stored')
})

test('the offset survives a restart and a handled update is not redelivered', async () => {
  const h = harness()
  h.bot.push({ message: { text: 'a' } })
  const first = h.start()
  await waitFor(() => h.rigged.store.get('offset') === 102, 'first offset')
  await first.stop()
  h.bot.push({ message: { text: 'again' } })
  const second = h.start()
  await waitFor(() => h.seen.length === 2, 'second update')
  await second.stop()
  expect(h.seen.map((update) => update.update_id)).toEqual([101, 102])
  const offsets = h.bot.of('getUpdates').map((call) => call.params.offset)
  expect(offsets).toContain(102)
  expect(offsets).toContain(103)
})

test('an update whose handler throws is logged and not handled twice', async () => {
  const h = harness()
  h.bot.push({ message: { text: 'a' } })
  let calls = 0
  h.start(() => {
    calls += 1
    return Promise.reject(new Error('handler broke'))
  })
  await waitFor(() => h.rigged.store.get('offset') === 102, 'offset stored')
  expect(calls).toBe(1)
  expect(h.rigged.logged.some((entry) => entry.level === 'error' && JSON.stringify(entry.data).includes('handler broke'))).toBe(true)
})

test('failures back off 5 s doubling to 300 s, log each distinct text once, and a success resets the delay', async () => {
  const h = harness()
  h.bot.script('getUpdates', ...Array.from({ length: 9 }, () => down))
  h.start()
  await waitFor(() => h.delays.length >= 9, 'nine failures')
  expect(h.delays.slice(0, 9)).toEqual([5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000, 300000])
  expect(h.rigged.logged.filter((entry) => entry.level === 'error')).toHaveLength(1)
  await waitFor(() => h.bot.of('getUpdates').length >= 11, 'recovered')
  h.bot.script('getUpdates', down)
  const before = h.delays.length
  await waitFor(() => h.delays.length > before, 'next failure')
  expect(h.delays[before]).toBe(5000)
  await waitFor(() => h.bot.of('setMyCommands').length >= 11, 'menu cleared at each restart')
})

test('stop ends the loop even while a poll is hanging', async () => {
  const h = harness()
  h.bot.script('getUpdates', 'hang')
  const polling = h.start()
  await waitFor(() => h.bot.of('getUpdates').length === 1, 'hanging poll')
  const started = Date.now()
  await polling.stop()
  expect(Date.now() - started).toBeLessThan(1000)
  const count = h.bot.calls.length
  await Bun.sleep(80)
  expect(h.bot.calls.length).toBe(count)
})

test('stop during a backoff wait ends the loop without another call', async () => {
  const bot = fakeBot()
  bots.push(bot)
  bot.script('getUpdates', down)
  const rigged = rig()
  const api = createBotApi({ token: FAKE_TOKEN, apiBase: bot.url })
  const polling = startPolling(
    api,
    rigged.ctx.kv,
    () => Promise.resolve(),
    (entry) => {
      rigged.ctx.log(entry)
    },
    { pollSeconds: 1 },
  )
  await waitFor(() => bot.of('getUpdates').length === 1, 'failed poll')
  await Bun.sleep(20)
  await polling.stop()
  await Bun.sleep(40)
  expect(bot.of('getUpdates')).toHaveLength(1)
})
