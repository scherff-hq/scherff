import { MAX_PERMISSION_OPTIONS, permissionOptionSchema, questionSchema } from '@scherff/protocol'
import type { Ulid } from '@scherff/sdk'
import { z } from 'zod'
import { hubKey } from '../sessions/directory'
import type { InteractionKind, InteractionRow } from '../store/interactions'
import type { Store } from '../store/store'

export const ASK_STATES = ['open', 'suspended', 'deferred'] as const

export type AskState = (typeof ASK_STATES)[number]

const pickSchema = z.union([z.object({ option: z.number().int() }), z.object({ options: z.array(z.number().int()) }), z.object({ text: z.string() })])

export const permissionDataSchema = z.object({
  requestId: z.string(),
  tool: z.string(),
  description: z.string(),
  preview: z.string(),
  messageId: z.string().optional(),
  call: z.string().optional(),
  options: z.array(permissionOptionSchema).max(MAX_PERMISSION_OPTIONS).optional(),
})

export const askDataSchema = z.object({
  questions: z.array(questionSchema),
  previews: z.array(z.string()),
  items: z.array(
    z.object({
      messageId: z.string().optional(),
      selected: z.array(z.number().int()),
      answer: z.string().optional(),
      pick: pickSchema.optional(),
      answerMessageId: z.string().optional(),
    }),
  ),
})

export type PermissionData = z.infer<typeof permissionDataSchema>
export type AskData = z.infer<typeof askDataSchema>
export type AskQuestion = z.infer<typeof questionSchema>
export type AskPick = z.infer<typeof pickSchema>

export interface Entry<D, S extends string> {
  id: Ulid
  machineId: string
  tag: string
  conversationId: Ulid
  state: S
  data: D
  createdAt: number
}

export type PermissionEntry = Entry<PermissionData, 'open'>
export type AskEntry = Entry<AskData, AskState>

const askStateSchema = z.enum(ASK_STATES)

export class InteractionStore {
  private readonly counts = new Map<string, number>()

  private constructor(private readonly store: Store) {}

  static async load(store: Store): Promise<InteractionStore> {
    const loaded = new InteractionStore(store)
    for (const row of await store.interactions.all()) loaded.count(hubKey(row.machineId, row.tag), 1)
    return loaded
  }

  has(key: string): boolean {
    return (this.counts.get(key) ?? 0) > 0
  }

  async addPermission(entry: PermissionEntry): Promise<void> {
    await this.add('permission', entry, entry.data)
  }

  async addAsk(entry: AskEntry): Promise<void> {
    await this.add('ask', entry, entry.data)
  }

  async permission(id: Ulid): Promise<PermissionEntry | undefined> {
    const row = await this.store.interactions.get(id)
    return row?.kind === 'permission' ? this.permissionOf(row) : undefined
  }

  async ask(id: Ulid): Promise<AskEntry | undefined> {
    const row = await this.store.interactions.get(id)
    return row?.kind === 'ask' ? this.askOf(row) : undefined
  }

  async permissionsOf(machineId: string, tag: string): Promise<PermissionEntry[]> {
    return (await this.store.interactions.forSession(machineId, tag, 'permission')).map((row) => this.permissionOf(row))
  }

  async asksOf(machineId: string, tag: string): Promise<AskEntry[]> {
    return (await this.store.interactions.forSession(machineId, tag, 'ask')).map((row) => this.askOf(row))
  }

  async savePermission(entry: PermissionEntry): Promise<void> {
    await this.store.interactions.save(entry.id, { data: JSON.stringify(entry.data) })
  }

  async saveAsk(entry: AskEntry): Promise<void> {
    await this.store.interactions.save(entry.id, { state: entry.state, data: JSON.stringify(entry.data) })
  }

  async remove(entry: { id: Ulid; machineId: string; tag: string }): Promise<void> {
    await this.store.interactions.remove(entry.id)
    this.count(hubKey(entry.machineId, entry.tag), -1)
  }

  private async add(kind: InteractionKind, entry: Entry<unknown, string>, data: unknown): Promise<void> {
    await this.store.interactions.add({
      id: entry.id,
      kind,
      machineId: entry.machineId,
      tag: entry.tag,
      conversationId: entry.conversationId,
      state: entry.state,
      data: JSON.stringify(data),
      createdAt: entry.createdAt,
    })
    this.count(hubKey(entry.machineId, entry.tag), 1)
  }

  private count(key: string, by: number): void {
    const next = Math.max(0, (this.counts.get(key) ?? 0) + by)
    if (next === 0) this.counts.delete(key)
    else this.counts.set(key, next)
  }

  private permissionOf(row: InteractionRow): PermissionEntry {
    return { ...base(row), state: 'open', data: permissionDataSchema.parse(JSON.parse(row.data)) }
  }

  private askOf(row: InteractionRow): AskEntry {
    return { ...base(row), state: askStateSchema.parse(row.state), data: askDataSchema.parse(JSON.parse(row.data)) }
  }
}

function base(row: InteractionRow): Omit<Entry<unknown, string>, 'state' | 'data'> {
  return { id: row.id, machineId: row.machineId, tag: row.tag, conversationId: row.conversationId, createdAt: row.createdAt }
}
