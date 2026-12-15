import type { AdapterContext, Locale } from '@scherff/sdk'
import { z } from 'zod'
import type { BotApi } from '../bot/api'
import { ui } from '../i18n/ui'
import type { WebLoginTaps } from '../inbound/env'
import { escapeHtml } from '../render/html'

const LINK_LIFETIME_MS = 5 * 60_000
const COMMAND_TIMEOUT_MS = 10_000
const KV_KEY = 'panel-links'
const LINK = /^https?:\/\/\S+$/

const pendingSchema = z.array(z.object({ messageId: z.number().int(), deleteAt: z.number() }))

interface Pending {
  messageId: number
  deleteAt: number
}

export interface WebLoginDeps {
  api: BotApi
  ctx: AdapterContext
  chatId: number
  locale: Locale
  command: string[]
  now: () => number
  sleep: (ms: number) => Promise<void>
  timeoutMs?: number
}

export interface WebLogin extends WebLoginTaps {
  restore(): Promise<void>
  stop(): void
}

interface Outcome {
  ok: boolean
  stdout: string
}

interface Drain {
  text: Promise<string>
  cancel(): void
}

function drain(stream: ReadableStream<Uint8Array>): Drain {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const read = async (): Promise<string> => {
    let text = ''
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += decoder.decode(chunk.value, { stream: true })
    return text + decoder.decode()
  }
  return {
    text: read().catch(() => ''),
    cancel() {
      void reader.cancel()
    },
  }
}

class PanelLogin implements WebLogin {
  private stopped = false
  private lock: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: WebLoginDeps) {}

  tap(kind: string, threadId: number | undefined): Promise<string | undefined> {
    if (kind === 'login') return this.login(threadId)
    if (kind === 'revoke') return this.revoke()
    return Promise.resolve(undefined)
  }

  async restore(): Promise<void> {
    for (const entry of await this.load()) this.schedule(entry)
  }

  stop(): void {
    this.stopped = true
  }

  private async login(threadId: number | undefined): Promise<string | undefined> {
    const { api, chatId, locale, now } = this.deps
    const outcome = await this.run('login-link')
    const link = outcome.stdout.split('\n')[0]?.trim() ?? ''
    if (!outcome.ok || !LINK.test(link)) return ui(locale, 'panel.failed')
    const messageId = await api.sendMessage({
      chatId,
      text: escapeHtml(link),
      silent: true,
      noPreview: true,
      ...(threadId === undefined ? {} : { threadId }),
    })
    const entry = { messageId, deleteAt: now() + LINK_LIFETIME_MS }
    await this.update((list) => [...list, entry])
    this.schedule(entry)
    return undefined
  }

  private async revoke(): Promise<string> {
    const outcome = await this.run('revoke')
    return ui(this.deps.locale, outcome.ok ? 'panel.revoked' : 'panel.failed')
  }

  private schedule(entry: Pending): void {
    const { api, chatId, now, sleep } = this.deps
    void sleep(Math.max(0, entry.deleteAt - now())).then(async () => {
      if (this.stopped) return
      try {
        await api.deleteMessage(chatId, entry.messageId)
        await this.update((list) => list.filter((item) => item.messageId !== entry.messageId))
      } catch (error) {
        this.deps.ctx.log({
          level: 'warn',
          message: 'telegram panel link not deleted',
          data: { error: error instanceof Error ? error.message : String(error) },
        })
      }
    })
  }

  private async run(argument: string): Promise<Outcome> {
    const { ctx, command, timeoutMs } = this.deps
    try {
      const process = Bun.spawn([...command, argument], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout: timeoutMs ?? COMMAND_TIMEOUT_MS })
      const out = drain(process.stdout)
      const err = drain(process.stderr)
      const code = await process.exited
      if (process.signalCode !== null) {
        out.cancel()
        err.cancel()
      }
      const [stdout, stderr] = await Promise.all([out.text, err.text])
      if (code !== 0) ctx.log({ level: 'error', message: 'telegram panel command failed', data: { argument, code, stderr: stderr.trim() } })
      return { ok: code === 0, stdout }
    } catch (error) {
      ctx.log({
        level: 'error',
        message: 'telegram panel command not started',
        data: { argument, error: error instanceof Error ? error.message : String(error) },
      })
      return { ok: false, stdout: '' }
    }
  }

  private async load(): Promise<Pending[]> {
    const parsed = pendingSchema.safeParse(await this.deps.ctx.kv.get(KV_KEY))
    return parsed.success ? parsed.data : []
  }

  private update(change: (list: Pending[]) => Pending[]): Promise<void> {
    const next = this.lock.then(async () => {
      await this.deps.ctx.kv.put(KV_KEY, change(await this.load()))
    })
    this.lock = next.catch(() => undefined)
    return next
  }
}

export function createWebLogin(deps: WebLoginDeps): WebLogin {
  return new PanelLogin(deps)
}
