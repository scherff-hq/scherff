import { memorySettingsSchema } from '@scherff/protocol'
import type { MemorySettings } from '@scherff/protocol'
import type { SettingsRepo } from '../store/settings'

const MEMORY_KEY = 'memory'
const MEMORY_PROMPTED_KEY = 'memory.prompted'
const HUB_RETIRED_KEY = 'memory.hubRetired'

const ON = '1'

export async function loadMemorySettings(settings: SettingsRepo): Promise<MemorySettings | null> {
  const raw = await settings.get(MEMORY_KEY)
  if (raw === undefined) return null
  try {
    const parsed = memorySettingsSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function saveMemorySettings(settings: SettingsRepo, value: MemorySettings): Promise<void> {
  return settings.set(MEMORY_KEY, JSON.stringify(value))
}

export async function memoryPrompted(settings: SettingsRepo): Promise<boolean> {
  return (await settings.get(MEMORY_PROMPTED_KEY)) === ON
}

export function setMemoryPrompted(settings: SettingsRepo): Promise<void> {
  return settings.set(MEMORY_PROMPTED_KEY, ON)
}

export async function hubRetired(settings: SettingsRepo): Promise<boolean> {
  return (await settings.get(HUB_RETIRED_KEY)) === ON
}

export async function setHubRetired(settings: SettingsRepo, on: boolean): Promise<void> {
  if (on) await settings.set(HUB_RETIRED_KEY, ON)
  else await settings.remove(HUB_RETIRED_KEY)
}
