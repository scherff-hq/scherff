import type { AdapterKv, AdapterLogEntry } from '@scherff/sdk'
import type { BotApi, TelegramUpdate } from './api'
import { maskToken } from './errors'

export interface PollingTuning {
  pollSeconds?: number
  backoffMinMs?: number
  backoffMaxMs?: number
  sleep?: (ms: number) => Promise<void>
}

export interface Polling {
  stop(): Promise<void>
}

const ALLOWED_UPDATES = ['message', 'edited_message', 'callback_query']
const BACKOFF_MIN_MS = 5_000
const BACKOFF_MAX_MS = 300_000
const POLL_SECONDS = 30

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish)
  })
}

function describe(error: unknown): string {
  return maskToken(error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, ' ')
    .trim()
}

interface Loop {
  api: BotApi
  kv: AdapterKv
  onUpdate: (update: TelegramUpdate) => Promise<void>
  log: (entry: AdapterLogEntry) => void
  tuning: PollingTuning
  controller: AbortController
  reported: Set<string>
}

function report(loop: Loop, message: string, error: unknown): void {
  const text = describe(error)
  if (loop.reported.has(text)) return
  loop.reported.add(text)
  loop.log({ level: 'error', message, data: { error: text } })
}

async function handle(loop: Loop, update: TelegramUpdate): Promise<void> {
  try {
    await loop.onUpdate(update)
  } catch (error) {
    loop.log({ level: 'error', message: 'telegram update failed', data: { updateId: update.update_id, error: describe(error) } })
  }
  await loop.kv.put('offset', update.update_id + 1)
}

async function pollOnce(loop: Loop): Promise<void> {
  const stored = await loop.kv.get('offset')
  const updates = await loop.api.getUpdates({
    timeoutSeconds: loop.tuning.pollSeconds ?? POLL_SECONDS,
    allowedUpdates: ALLOWED_UPDATES,
    signal: loop.controller.signal,
    ...(typeof stored === 'number' ? { offset: stored } : {}),
  })
  loop.reported.clear()
  for (const update of updates) await handle(loop, update)
}

async function startUp(loop: Loop): Promise<void> {
  await loop.api.deleteWebhook()
  loop.api.setMyCommands([]).catch((error: unknown) => {
    report(loop, 'telegram command menu not cleared', error)
  })
}

async function run(loop: Loop): Promise<void> {
  const min = loop.tuning.backoffMinMs ?? BACKOFF_MIN_MS
  const max = loop.tuning.backoffMaxMs ?? BACKOFF_MAX_MS
  const wait = loop.tuning.sleep ?? ((ms: number) => abortableSleep(ms, loop.controller.signal))
  const stopped = (): boolean => loop.controller.signal.aborted
  let delay = min
  let started = false
  while (!stopped()) {
    try {
      if (!started) {
        await startUp(loop)
        started = true
      }
      await pollOnce(loop)
      delay = min
    } catch (error) {
      if (stopped()) break
      started = false
      report(loop, 'telegram polling failed', error)
      await wait(delay)
      delay = Math.min(delay * 2, max)
    }
  }
}

export function startPolling(
  api: BotApi,
  kv: AdapterKv,
  onUpdate: (update: TelegramUpdate) => Promise<void>,
  log: (entry: AdapterLogEntry) => void,
  tuning: PollingTuning = {},
): Polling {
  const controller = new AbortController()
  const loop = run({ api, kv, onUpdate, log, tuning, controller, reported: new Set() })
  return {
    async stop() {
      controller.abort()
      await loop
    },
  }
}
