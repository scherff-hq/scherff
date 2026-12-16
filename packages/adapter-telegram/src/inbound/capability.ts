import { providerLabelOf, t } from '@scherff/sdk'
import type { ProviderCapabilities, Ulid } from '@scherff/sdk'
import { say } from './env'
import type { InboundEnv } from './env'

export async function unsupported(env: InboundEnv, threadId: number, conversationId: Ulid, needs: keyof ProviderCapabilities): Promise<boolean> {
  const dashboard = await env.ctx.dashboard()
  const entry = dashboard.sessions.find((session) => session.conversationId === conversationId)
  if (entry === undefined || entry.capabilities[needs]) return false
  const label = providerLabelOf(
    dashboard.machines.find((machine) => machine.id === entry.machineId),
    entry.provider,
  )
  await say(env, threadId, t(env.locale, 'not_supported', { provider: label }))
  return true
}
