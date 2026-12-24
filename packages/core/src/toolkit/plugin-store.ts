import { PLUGINS_MAX } from '@scherff/protocol'
import { toolkitPluginRecordSchema } from '@scherff/sdk'
import type { ToolkitPluginRecord } from '@scherff/sdk'
import { z } from 'zod'
import type { SettingsRepo } from '../store/settings'

const PLUGINS_KEY = 'toolkit-plugins'
const listSchema = z.array(toolkitPluginRecordSchema).max(PLUGINS_MAX)

export async function loadPlugins(settings: SettingsRepo): Promise<ToolkitPluginRecord[]> {
  const raw = await settings.get(PLUGINS_KEY)
  if (raw === undefined) return []
  try {
    const parsed = listSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function savePlugins(settings: SettingsRepo, list: ToolkitPluginRecord[]): Promise<void> {
  return settings.set(PLUGINS_KEY, JSON.stringify(list))
}
