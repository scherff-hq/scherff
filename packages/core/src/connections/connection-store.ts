import { join } from 'node:path'
import { z } from 'zod'
import { hubConnectionSchema } from '@scherff/protocol'
import type { HubConnection } from '@scherff/protocol'
import type { SettingsRepo } from '../store/settings'
import { createSecretsFile } from '../toolkit/secrets'
import type { ToolkitSecrets } from '../toolkit/secrets'

const CONNECTIONS_KEY = 'connections'
export const CONNECTIONS_DIR = 'connections'
export const CONNECTION_SECRETS_FILE = 'secrets.json'
export const KEY_HEADER = 'x-api-key'

export interface StoredConnection extends HubConnection {
  off: string[]
}

const storedSchema = hubConnectionSchema.extend({ off: z.array(z.string()).default([]) })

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
