import { ulidSchema } from '@scherff/sdk'
import type { Ulid } from '@scherff/sdk'
import { z } from 'zod'
import type { SettingsRepo } from '../store/settings'

const chatStateSchema = z.object({
  connectionId: z.string(),
  model: z.string(),
  named: z.boolean(),
  asked: ulidSchema.optional(),
  after: z.record(z.string(), z.string()).default({}),
  failed: ulidSchema.optional(),
  pending: ulidSchema.optional(),
  trimmed: z.boolean().optional(),
})

export type ChatState = z.infer<typeof chatStateSchema>

const keyOf = (conversationId: Ulid): string => `chat:${conversationId}`

export class Chat {
  running: Promise<void> | undefined
  abort: AbortController | undefined
  wanted = false
  moving = false
  private gone = false
  private writes: Promise<unknown> = Promise.resolve()

  constructor(
    readonly id: Ulid,
    private readonly settings: SettingsRepo,
    readonly state: ChatState,
  ) {}

  save(): Promise<void> {
    return this.write(() => (this.gone ? Promise.resolve() : this.settings.set(keyOf(this.id), JSON.stringify(this.state))))
  }

  forget(): Promise<void> {
    this.gone = true
    return this.write(() => this.settings.remove(keyOf(this.id)))
  }

  private write(work: () => Promise<void>): Promise<void> {
    const done = this.writes.then(work)
    this.writes = done.catch(() => undefined)
    return done
  }
}

export async function loadChat(settings: SettingsRepo, conversationId: Ulid): Promise<Chat | undefined> {
  const raw = await settings.get(keyOf(conversationId))
  if (raw === undefined) return undefined
  try {
    const parsed = chatStateSchema.safeParse(JSON.parse(raw))
    return parsed.success ? new Chat(conversationId, settings, parsed.data) : undefined
  } catch {
    return undefined
  }
}
