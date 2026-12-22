import { join } from 'node:path'
import { z } from 'zod'
import { connectionBaseUrlSchema, hubConnectionSchema } from '@scherff/protocol'
import type { HubConnection } from '@scherff/protocol'
import { connectionChecksSchema } from '@scherff/sdk'
import type { ConnectionChecks } from '@scherff/sdk'
import type { SettingsRepo } from '../store/settings'
import { createSecretsFile } from '../toolkit/secrets'
import type { ToolkitSecrets } from '../toolkit/secrets'

const CONNECTIONS_KEY = 'connections'
export const CONNECTIONS_DIR = 'connections'
export const CONNECTION_SECRETS_FILE = 'secrets.json'
export const KEY_HEADER = 'x-api-key'

export type Wire = 'messages' | 'chat'

export interface StoredConnection extends HubConnection {
  baseUrl?: string | undefined
  wire?: Wire | undefined
  off: string[]
  checks?: ConnectionChecks | undefined
}

export const NO_CHECKS: ConnectionChecks = { auto: false, jev: false, ask: true }

const storedSchema = hubConnectionSchema.extend({
  baseUrl: connectionBaseUrlSchema.optional(),
  wire: z.enum(['messages', 'chat']).optional(),
  off: z.array(z.string()).default([]),
  checks: connectionChecksSchema.optional(),
})

export async function loadConnections(settings: SettingsRepo): Promise<StoredConnection[] | undefined> {
  const raw = await settings.get(CONNECTIONS_KEY)
  if (raw === undefined) return []
  try {
    const parsed = z.array(storedSchema).safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function saveConnections(settings: SettingsRepo, list: StoredConnection[]): Promise<void> {
  return settings.set(CONNECTIONS_KEY, JSON.stringify(list))
}

export function createConnectionSecrets(home: string): ToolkitSecrets {
  return createSecretsFile(join(home, CONNECTIONS_DIR, CONNECTION_SECRETS_FILE))
}
