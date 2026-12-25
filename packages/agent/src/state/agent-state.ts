import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { writeFileAtomic } from '../util/fs'

export const acpEntrySchema = z.object({
  provider: z.string().min(1),
  acpSessionId: z.string().min(1),
  cwd: z.string(),
  startedAt: z.number(),
  updatedAt: z.number(),
  title: z.string(),
  live: z.boolean(),
  account: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
})

export type AcpEntry = z.infer<typeof acpEntrySchema>

export interface AgentStateData {
  tags: Record<string, string>
  cwds: Record<string, string>
  activity: Record<string, number>
  sessionAccounts: Record<string, string>
  accountSince: Record<string, number>
  lastAccounts: Record<string, string>
  sessionModels: Record<string, string>
  acp: Record<string, AcpEntry>
  boot?: string
}

function entries<T>(raw: unknown, keep: (value: unknown) => value is T): Record<string, T> {
  const out: Record<string, T> = {}
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw)) if (keep(value)) out[key] = value
  return out
}

const isString = (v: unknown): v is string => typeof v === 'string'
const isAcpEntry = (v: unknown): v is AcpEntry => acpEntrySchema.safeParse(v).success
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export class AgentState {
  constructor(private readonly path: string) {}

  load(): AgentStateData {
    let raw: Record<string, unknown> = {}
    if (existsSync(this.path)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
        if (typeof parsed === 'object' && parsed !== null) raw = parsed as Record<string, unknown>
      } catch {
        raw = {}
      }
    }
    return {
      tags: entries(raw.tags, isString),
      cwds: entries(raw.cwds, isString),
      activity: entries(raw.activity, isFiniteNumber),
      sessionAccounts: entries(raw.sessionAccounts, isString),
      accountSince: entries(raw.accountSince, isFiniteNumber),
      lastAccounts: entries(raw.lastAccounts, isString),
      sessionModels: entries(raw.sessionModels, isString),
      acp: entries(raw.acp, isAcpEntry),
      ...(isString(raw.boot) ? { boot: raw.boot } : {}),
    }
  }

  save(data: AgentStateData): void {
    writeFileAtomic(this.path, JSON.stringify(data, null, 2))
  }

  update(change: (data: AgentStateData) => void): void {
    const data = this.load()
    change(data)
    this.save(data)
  }

  getActivity(tag: string): number | undefined {
    return this.load().activity[tag]
  }

  setActivity(tag: string, at: number): void {
    this.update((data) => {
      data.activity[tag] = at
    })
  }

  clearActivity(tag: string): void {
    if (this.getActivity(tag) === undefined) return
    this.update((data) => {
      Reflect.deleteProperty(data.activity, tag)
    })
  }

  accountForSession(sessionId: string): string | undefined {
    return this.load().sessionAccounts[sessionId]
  }

  accountSince(sessionId: string): number | undefined {
    return this.load().accountSince[sessionId]
  }

  setAccountForSession(sessionId: string, accountId: string, now: number): void {
    this.update((data) => {
      if (data.sessionAccounts[sessionId] !== accountId) data.accountSince[sessionId] = now
      data.sessionAccounts[sessionId] = accountId
    })
  }

  modelForSession(sessionId: string): string | undefined {
    return this.load().sessionModels[sessionId]
  }

  setModelForSession(sessionId: string, model: string): void {
    this.update((data) => {
      data.sessionModels[sessionId] = model
    })
  }

  lastAccount(machine: string): string | undefined {
    return this.load().lastAccounts[machine]
  }

  setLastAccount(machine: string, accountId: string): void {
    this.update((data) => {
      data.lastAccounts[machine] = accountId
    })
  }

  forgetAccount(accountId: string): void {
    this.update((data) => {
      for (const map of [data.sessionAccounts, data.lastAccounts]) {
        for (const [key, value] of Object.entries(map)) {
          if (value !== accountId) continue
          Reflect.deleteProperty(map, key)
          if (map === data.sessionAccounts) Reflect.deleteProperty(data.accountSince, key)
        }
      }
    })
  }
}
