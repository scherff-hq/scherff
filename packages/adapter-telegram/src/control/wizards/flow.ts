import { createHash } from 'node:crypto'
import { refusalText } from '@scherff/sdk'
import type { Action, AdapterContext, DashboardState, IntentResult, Locale } from '@scherff/sdk'
import type { BotApi, Keyboard } from '../../bot/api'
import type { TelegramKey } from '../../i18n/keys'
import { ui } from '../../i18n/ui'
import { escapeHtml } from '../../render/html'
import { loadControl } from '../topic'

const PROMPT_MS = 60_000
const KEY_LENGTH = 12
const MEMORY_LIMIT = 500
const TOAST_LIMIT = 200
const BACK = 'back'

export type FlowName = 'new' | 'res' | 'repo'

export interface Step {
  kind: 'machine' | 'folder' | 'provider' | 'past' | 'account' | 'repo' | 'type' | 'change'
  flow?: FlowName
  machineId?: string
  path?: string
  provider?: string
  sessionId?: string
  accountId?: string
  label?: string
  repo?: string
}

export interface StepButton {
  text: string
  step: Step
}

export interface NamePrompt {
  kind: 'name'
  machineId: string
  path: string
  provider?: string
  accountId?: string
}

export interface AddressPrompt {
  kind: 'address'
  machineId: string
}

export type Prompt = NamePrompt | AddressPrompt

interface WizardControl {
  toBottom(): Promise<void>
  ping(conversationId: string): Promise<boolean>
}

export interface WizardDeps {
  api: BotApi
  ctx: AdapterContext
  chatId: number
  locale: Locale
  sleep: (ms: number) => Promise<void>
  control: WizardControl
}

export interface Handlers {
  begin(wizards: Wizards, flow: FlowName, messageId: number | undefined): Promise<string | undefined>
  step(wizards: Wizards, step: Step, messageId: number | undefined): Promise<string | undefined>
  typed(wizards: Wizards, prompt: Prompt, text: string): Promise<void>
  expired(wizards: Wizards, prompt: Prompt): Promise<void>
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class Wizards {
  private readonly steps = new Map<string, Step>()
  private readonly transient = new Set<number>()
  private prompt: Prompt | undefined
  private ticket = 0

  constructor(
    readonly deps: WizardDeps,
    private readonly handlers: Handlers,
  ) {}

  state(): Promise<DashboardState> {
    return this.deps.ctx.dashboard()
  }

  html(key: TelegramKey, params: Record<string, string> = {}): string {
    const escaped = Object.fromEntries(Object.entries(params).map(([name, value]) => [name, escapeHtml(value)]))
    return ui(this.deps.locale, key, escaped)
  }

  plain(key: TelegramKey, params: Record<string, string> = {}): string {
    return ui(this.deps.locale, key, params)
  }

  toast(result: IntentResult): string | undefined {
    return result.ok ? undefined : this.refusal(result)
  }

  refusal(result: Extract<IntentResult, { ok: false }>): string {
    return Array.from(refusalText(this.deps.locale, result)).slice(0, TOAST_LIMIT).join('')
  }

  run(action: Action): Promise<IntentResult> {
    return this.deps.ctx.send({ type: 'perform', action })
  }

  async say(html: string): Promise<void> {
    const threadId = await this.threadId()
    if (threadId === undefined) return
    await this.deps.api.sendMessage({ chatId: this.deps.chatId, threadId, text: html, silent: true })
  }

  async show(messageId: number | undefined, html: string, rows: StepButton[][]): Promise<number> {
    const { api, chatId } = this.deps
    const keyboard = this.keyboard(rows)
    if (messageId !== undefined && this.transient.has(messageId)) {
      await api.editMessageText({ chatId, messageId, text: html, keyboard })
      return messageId
    }
    const threadId = await this.threadId()
    if (threadId === undefined) throw new Error('control topic is missing')
    const sent = await api.sendMessage({ chatId, threadId, text: html, silent: true, keyboard })
    this.transient.add(sent)
    return sent
  }

  expect(prompt: Prompt): void {
    this.ticket += 1
    const ticket = this.ticket
    this.prompt = prompt
    this.deps
      .sleep(PROMPT_MS)
      .then(() => this.expire(ticket))
      .catch((error: unknown) => {
        this.deps.ctx.log({ level: 'error', message: 'telegram wizard timeout failed', data: { error: reason(error) } })
      })
  }

  async finish(): Promise<void> {
    this.cancel()
    const ids = [...this.transient]
    this.transient.clear()
    this.steps.clear()
    for (const id of ids) {
      try {
        await this.deps.api.deleteMessage(this.deps.chatId, id)
      } catch (error) {
        this.deps.ctx.log({ level: 'warn', message: 'telegram wizard message not deleted', data: { error: reason(error) } })
      }
    }
    await this.deps.control.toBottom()
  }

  async tap(value: string, messageId: number | undefined): Promise<string | undefined> {
    if (value === 'new' || value === 'res' || value === 'repo') return this.handlers.begin(this, value, messageId)
    if (value === BACK) {
      await this.finish()
      return undefined
    }
    const step = this.steps.get(value)
    if (step === undefined) return this.refusal({ ok: false, code: 'action_stale' })
    return this.handlers.step(this, step, messageId)
  }

  async answer(threadId: number, messageId: number, text: string): Promise<boolean> {
    const prompt = this.prompt
    if (prompt === undefined || threadId !== (await this.threadId())) return false
    this.cancel()
    this.transient.add(messageId)
    await this.handlers.typed(this, prompt, text)
    return true
  }

  async moved(threadId: number): Promise<void> {
    if (threadId === (await this.threadId())) await this.deps.control.toBottom()
  }

  cancel(): void {
    this.ticket += 1
    this.prompt = undefined
  }

  stop(): void {
    this.cancel()
  }

  private async expire(ticket: number): Promise<void> {
    const prompt = this.prompt
    if (this.ticket !== ticket || prompt === undefined) return
    this.cancel()
    await this.handlers.expired(this, prompt)
  }

  private async threadId(): Promise<number | undefined> {
    return (await loadControl(this.deps.ctx.kv))?.threadId
  }

  private keyboard(rows: StepButton[][]): Keyboard {
    if (this.steps.size > MEMORY_LIMIT) this.steps.clear()
    const keyed = rows.map((row) =>
      row.map((button) => {
        const key = createHash('sha256').update(JSON.stringify(button.step)).digest('base64url').slice(0, KEY_LENGTH)
        this.steps.set(key, button.step)
        return { text: button.text, data: `w:${key}` }
      }),
    )
    return [...keyed, [{ text: ui(this.deps.locale, 'wizard.back'), data: `w:${BACK}` }]]
  }
}
