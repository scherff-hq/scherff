import { z } from 'zod'
import { PLUGIN_PAYLOAD_MAX_BYTES } from './limits'
import type { Account } from './session'

export const PLUGIN_NAME = /^[a-z][a-z0-9-]{0,39}$/

export function jsonWithinBytes(payload: unknown, max: number): boolean {
  try {
    const text = JSON.stringify(payload) as string | undefined
    return text === undefined || new TextEncoder().encode(text).length <= max
  } catch {
    return false
  }
}

export const pluginMessageSchema = z.object({
  type: z.literal('plugin'),
  plugin: z.string().regex(PLUGIN_NAME),
  kind: z.string().min(1).max(64),
  payload: z.unknown().refine((payload) => jsonWithinBytes(payload, PLUGIN_PAYLOAD_MAX_BYTES)),
})

export type PluginMessage = z.infer<typeof pluginMessageSchema>

export interface PluginClock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface ProviderCommand {
  cmd: string[]
  env: Record<string, string>
}

export interface AgentPluginContext {
  send(kind: string, payload: unknown): boolean
  accounts(): Account[]
  readonly home: string
  readonly clock: PluginClock
  onError(e: unknown): void
  providerCommand(provider: string, accountId?: string): ProviderCommand | undefined
}

export interface AgentPlugin {
  readonly name: string
  start(ctx: AgentPluginContext): void
  receive?(kind: string, payload: unknown): void
  stop(): void
}
