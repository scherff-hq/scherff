import { blockSchema, dashboardActionSchema, labelRefSchema, PLUGIN_DASHBOARD_BUTTONS_MAX, ulidSchema } from '@scherff/sdk'
import type {
  Conversation,
  DashboardAction,
  Message,
  PluginActionHandler,
  PluginDashboardEntry,
  PluginDone,
  PluginEdit,
  PluginFilePut,
  PluginHandle,
  PluginHooks,
  PluginPost,
  PluginPosted,
  PluginRefusal,
  PluginSessionRequest,
  PluginSessionStarted,
  Ulid,
} from '@scherff/sdk'
import { z } from 'zod'
import { refuse } from '../input/common'
import { tooLarge } from '../input/files-in'
import type { Clock } from '../util/clock'
import type { AgentHandler, AgentLink } from './agent-link'
import { guarded } from './guard'
import type { PluginServices } from './services'

export interface PluginHandleOptions {
  id: string
  services: PluginServices
  clock: Clock
  log: (e: unknown) => void
  agent: AgentLink
}

const blocksSchema = z.array(blockSchema)
const rowsSchema = z.array(z.array(dashboardActionSchema))
const nameSchema = z.string().min(1)

function invalid(field: string): PluginRefusal {
  return refuse('invalid_command', { field })
}

export class HubPluginHandle implements PluginHandle {
  readonly conversations: PluginHandle['conversations']
  readonly files: PluginHandle['files']
  readonly clock: PluginHandle['clock']
  private unregisterActions: (() => void) | undefined

  constructor(private readonly options: PluginHandleOptions) {
    this.clock = options.clock
    this.conversations = {
      open: (input) => this.open(input),
      close: (id) => this.setStatus(id, 'closed'),
      reopen: (id) => this.setStatus(id, 'open'),
    }
    this.files = { put: (bytes, name, mime) => this.putFile(bytes, name, mime) }
  }

  post(conversationId: Ulid, post: PluginPost): Promise<PluginPosted> {
    return guarded<{ ok: true; messageId: Ulid }>(this.options.log, async () => {
      const { store, records } = this.options.services
      if (!blocksSchema.safeParse(post.blocks).success) return invalid('blocks')
      if (!rowsSchema.safeParse(post.buttons ?? []).success || !this.ownRows(post.buttons)) return this.buttonRefusal(post.buttons)
      const target = await store.conversations.get(conversationId)
      if (target === undefined) return invalid('conversationId')
      if (!this.mayPostInto(target)) return refuse('not_supported')
      if (post.replyTo !== undefined && (await store.messages.get(post.replyTo))?.conversationId !== conversationId) return invalid('replyTo')
      const message = await records.createMessage({
        conversationId,
        author: { kind: 'plugin', plugin: this.options.id },
        blocks: post.blocks,
        actions: this.buttons(post.buttons),
        notify: post.notify,
        ...(post.replyTo === undefined ? {} : { replyTo: post.replyTo }),
      })
      return { ok: true, messageId: message.id }
    })
  }

  edit(messageId: Ulid, edit: PluginEdit): Promise<PluginDone> {
    return guarded<{ ok: true }>(this.options.log, async () => {
      if (!blocksSchema.safeParse(edit.blocks).success) return invalid('blocks')
      if (!rowsSchema.safeParse(edit.buttons ?? []).success || !this.ownRows(edit.buttons)) return this.buttonRefusal(edit.buttons)
      const found = await this.ownMessage(messageId)
      if ('ok' in found) return found
      const { records } = this.options.services
      await records.updateMessage(messageId, {
        blocks: edit.blocks,
        ...(edit.buttons === undefined ? {} : { actions: this.buttons(edit.buttons) }),
        editedAt: this.options.clock.now(),
      })
      return { ok: true }
    })
  }

  delete(messageId: Ulid): Promise<PluginDone> {
    return guarded<{ ok: true }>(this.options.log, async () => {
      const found = await this.ownMessage(messageId)
      if ('ok' in found) return found
      await this.options.services.records.deleteMessage(messageId)
      return { ok: true }
    })
  }

  actions(handlers: Record<string, PluginActionHandler>): void {
    this.unregisterActions?.()
    this.unregisterActions = this.options.services.actions.register(this.options.id, handlers)
  }

  hooks(hooks: PluginHooks): void {
    this.options.services.hooks.set(this.options.id, hooks)
  }

  onAgent(kind: string, handler: AgentHandler): void {
    this.options.agent.onAgent(kind, handler)
  }

  sendAgent(machineId: string, kind: string, payload: unknown): boolean {
    return this.options.agent.sendAgent(machineId, kind, payload)
  }

  dashboardButtons(buttons: PluginDashboardEntry[]): void {
    const { id, services } = this.options
    if (buttons.length > PLUGIN_DASHBOARD_BUTTONS_MAX) throw new Error(`plugin ${id} set more than ${String(PLUGIN_DASHBOARD_BUTTONS_MAX)} dashboard buttons`)
    const ids = new Set<string>()
    for (const button of buttons) {
      const own = button.action.type === 'plugin.action' && button.action.plugin === id
      if (!own || !labelRefSchema.safeParse(button.label).success || button.id === '' || ids.has(button.id)) {
        throw new Error(`plugin ${id} set an invalid dashboard button ${button.id}`)
      }
      ids.add(button.id)
    }
    services.dashboard.setPluginButtons(
      id,
      buttons.map((button) => ({ plugin: id, ...button })),
    )
  }

  startSession(request: PluginSessionRequest): Promise<PluginSessionStarted> {
    return guarded<{ ok: true; conversationId: Ulid }>(this.options.log, async () => {
      const { services } = this.options
      if (request.conversationId !== undefined) {
        const target = await services.store.conversations.get(request.conversationId)
        if (target === undefined) return invalid('conversationId')
        if (target.kind !== 'plugin' || target.plugin !== this.options.id) return refuse('not_supported')
        if (target.status === 'closed') return invalid('conversationId')
      }
      return services.startSession(this.options.id, request)
    })
  }

  release(): void {
    const { id, services, agent } = this.options
    this.unregisterActions?.()
    this.unregisterActions = undefined
    services.hooks.delete(id)
    agent.release()
    services.dashboard.setPluginButtons(id, [])
  }

  private async open(input: { title: string }): Promise<Conversation> {
    if (!nameSchema.safeParse(input.title).success) throw new Error(`plugin ${this.options.id} opened a conversation without a title`)
    return this.options.services.records.openConversation({ kind: 'plugin', title: input.title, plugin: this.options.id })
  }

  private setStatus(id: Ulid, status: 'open' | 'closed'): Promise<PluginDone> {
    return guarded<{ ok: true }>(this.options.log, async () => {
      const { store, records } = this.options.services
      const found = await store.conversations.get(id)
      if (found === undefined) return invalid('conversationId')
      if (found.kind !== 'plugin' || found.plugin !== this.options.id) return refuse('not_supported')
      if (found.status === status) return { ok: true }
      if (status === 'closed') await records.closeConversation(id)
      else await records.reopenConversation(id)
      return { ok: true }
    })
  }

  private putFile(bytes: Uint8Array, name: string, mime: string): Promise<PluginFilePut> {
    return guarded<{ ok: true; file: Extract<PluginFilePut, { ok: true }>['file'] }>(this.options.log, async () => {
      if (!nameSchema.safeParse(name).success || !nameSchema.safeParse(mime).success) return invalid('name')
      const refusal = tooLarge(bytes)
      if (refusal !== undefined) return refusal
      return { ok: true, file: await this.options.services.store.files.put(bytes, name, mime) }
    })
  }

  private mayPostInto(conversation: Conversation): boolean {
    return conversation.kind === 'control' || (conversation.kind === 'plugin' && conversation.plugin === this.options.id)
  }

  private async ownMessage(messageId: Ulid): Promise<Message | PluginRefusal> {
    if (!ulidSchema.safeParse(messageId).success) return invalid('messageId')
    const found = await this.options.services.store.messages.get(messageId)
    if (found === undefined || found.deletedAt !== undefined) return invalid('messageId')
    const own = found.author.kind === 'plugin' && found.author.plugin === this.options.id
    return own ? found : refuse('not_supported')
  }

  private ownRows(rows: DashboardAction[][] | undefined): boolean {
    return (rows ?? []).flat().every((b) => b.action.type === 'plugin.action' && b.action.plugin === this.options.id)
  }

  private buttonRefusal(rows: DashboardAction[][] | undefined): PluginRefusal {
    return rowsSchema.safeParse(rows ?? []).success ? refuse('not_supported') : invalid('buttons')
  }

  private buttons(rows: DashboardAction[][] | undefined) {
    const { records } = this.options.services
    return (rows ?? []).map((row) => row.map((b) => records.button(b.action, b.label)))
  }
}
