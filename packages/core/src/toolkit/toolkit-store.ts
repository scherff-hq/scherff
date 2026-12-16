import { toolkitListSchema } from '@scherff/protocol'
import type { ToolkitEntry } from '@scherff/protocol'
import type { SettingsRepo } from '../store/settings'

const TOOLKIT_KEY = 'toolkit'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

export async function loadToolkit(settings: SettingsRepo): Promise<ToolkitEntry[]> {
  const raw = await settings.get(TOOLKIT_KEY)
  if (raw === undefined) return []
  try {
    const parsed = toolkitListSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function saveToolkit(settings: SettingsRepo, list: ToolkitEntry[]): Promise<void> {
  return settings.set(TOOLKIT_KEY, JSON.stringify(list))
}

export function upstreamAllowed(url: string, allowLoopbackHttp: boolean): boolean {
  const parsed = new URL(url)
  if (parsed.protocol === 'https:') return true
  return allowLoopbackHttp && parsed.protocol === 'http:' && LOOPBACK.has(parsed.hostname)
}

export function proxyBaseOf(agentUrl: string | undefined, agentPath: string): string {
  if (agentUrl === undefined) return ''
  const url = new URL(agentUrl)
  return `${url.protocol === 'wss:' ? 'https' : 'http'}://${url.host}${agentPath}/mcp`
}
