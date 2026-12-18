import type { Adapter, AdapterContext } from '@scherff/sdk'
import { createBotApi } from './bot/api'
import { startPolling } from './bot/polling'
import type { Polling, PollingTuning } from './bot/polling'
import { createControl } from './control/dashboard'
import type { Control } from './control/dashboard'
import { createWizards } from './control/wizards'
import type { Wizards } from './control/wizards'
import { createWebLogin } from './control/web-login'
import type { WebLogin } from './control/web-login'
import { createShortKeys } from './control/short-keys'
import { createInbound } from './inbound/router'
import { liveSessionsOnly } from './live-sessions'
import { parseOptions } from './options'
import type { TelegramOptions } from './options'
import { composeHandlers } from './sync/compose'
import { startEventLoop } from './sync/events'
import type { EventLoop } from './sync/events'
import { MessageMirror } from './sync/messages'
import { topicEvents } from './topics/events'
import { createTopics } from './topics/topics'

export type { TelegramOptions } from './options'

export interface AdapterTuning extends PollingTuning {
  now?: () => number
  commandTimeoutMs?: number
}

interface Running {
  polling: Polling
  events: EventLoop
  mirror: MessageMirror
  control: Control
  wizards: Wizards
  webLogin?: WebLogin
}

async function launch(parsed: TelegramOptions, tuning: AdapterTuning, ctx: AdapterContext): Promise<Running> {
  const api = createBotApi({ token: parsed.token, apiBase: parsed.apiBase, ...(tuning.sleep === undefined ? {} : { sleep: tuning.sleep }) })
  const locale = parsed.locale ?? ctx.locale
  const now = tuning.now ?? ((): number => Date.now())
  const sleep = tuning.sleep ?? ((ms: number): Promise<void> => Bun.sleep(ms))
  const { chatId } = parsed
  const topics = createTopics({ api, ctx, chatId, locale, ...(tuning.now === undefined ? {} : { now: tuning.now }) })
  const mirror = new MessageMirror({ api, ctx, topics, chatId, locale, tableWidth: parsed.tableWidth, now, sleep })
  await mirror.restore()
  const control = createControl({
    api,
    ctx,
    deliverer: mirror.deliverer,
    keys: createShortKeys(ctx.kv),
    chatId,
    locale,
    now,
    sleep,
    webLogin: parsed.webLogin !== undefined,
  })
  const wizards = createWizards({ api, ctx, chatId, locale, sleep, control })
  const webLogin =
    parsed.webLogin === undefined
      ? undefined
      : createWebLogin({
          api,
          ctx,
          chatId,
          locale,
          command: parsed.webLogin.command,
          now,
          sleep,
          ...(tuning.commandTimeoutMs === undefined ? {} : { timeoutMs: tuning.commandTimeoutMs }),
        })
  const polling = startPolling(
    api,
    ctx.kv,
    createInbound({ api, ctx, chatId, ownerId: parsed.ownerId, locale, now, control, wizard: wizards, ...(webLogin === undefined ? {} : { webLogin }) }),
    (entry) => {
      ctx.log(entry)
    },
    tuning,
  )
  const events = startEventLoop(
    ctx,
    composeHandlers(topicEvents({ topics, conversations: () => ctx.conversations(), dashboard: () => ctx.dashboard() }), mirror.handlers, control.handlers),
  )
  control.start()
  void webLogin?.restore()
  return { polling, events, mirror, control, wizards, ...(webLogin === undefined ? {} : { webLogin }) }
}

export function createAdapter(options: unknown, tuning: AdapterTuning = {}): Adapter {
  const parsed = parseOptions(options)
  let running: Running | undefined
  return {
    id: 'telegram',
    async start(ctx: AdapterContext): Promise<void> {
      if (running !== undefined) throw new Error('Telegram adapter already started')
      running = await launch(parsed, tuning, liveSessionsOnly(ctx))
      ctx.log({ level: 'info', message: 'telegram adapter started' })
    },
    async stop(): Promise<void> {
      const current = running
      running = undefined
      await current?.polling.stop()
      current?.wizards.stop()
      current?.webLogin?.stop()
      await current?.control.stop()
      await current?.mirror.stop()
      await current?.events.stop()
    },
  }
}
