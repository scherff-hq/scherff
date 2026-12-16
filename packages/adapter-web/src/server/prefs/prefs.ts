import type { AdapterKv } from '@scherff/sdk'
import type { z } from 'zod'
import type { Prefs } from '@scherff/client/schemas'
import { prefsPatchSchema, prefsSchema } from '@scherff/client/schemas'

const KEY = 'prefs'

export type PrefsPatch = z.infer<typeof prefsPatchSchema>

export interface PrefsStore {
  get(): Promise<Prefs>
  set(patch: PrefsPatch): Promise<Prefs>
  forget(folderId: string): Promise<Prefs>
}

const defaults = (): Prefs => ({ liveOnly: false, liveOnlyFolders: {}, pinned: [] })

export function createPrefs(kv: AdapterKv): PrefsStore {
  async function get(): Promise<Prefs> {
    const parsed = prefsSchema.safeParse(await kv.get(KEY))
    return parsed.success ? parsed.data : defaults()
  }

  return {
    get,
    async set(patch) {
      const current = await get()
      const { liveOnlyFolders } = patch
      const changes = Object.entries(liveOnlyFolders ?? {})
      const cleared = new Set(changes.filter(([, value]) => value === null).map(([id]) => id))
      const set = changes.flatMap(([id, value]) => (value === null ? [] : [[id, value] as const]))
      const folders = Object.fromEntries<boolean>([...Object.entries(current.liveOnlyFolders).filter(([id]) => !cleared.has(id)), ...set])
      const locale = patch.locale ?? current.locale
      const sidebarWidth = patch.sidebarWidth === null ? undefined : (patch.sidebarWidth ?? current.sidebarWidth)
      const notificationsEnabled = patch.notificationsEnabled ?? current.notificationsEnabled
      const next: Prefs = {
        liveOnly: patch.liveOnly ?? current.liveOnly,
        liveOnlyFolders: folders,
        pinned: patch.pinned ?? current.pinned,
        ...(locale === undefined ? {} : { locale }),
        ...(sidebarWidth === undefined ? {} : { sidebarWidth }),
        ...(notificationsEnabled === undefined ? {} : { notificationsEnabled }),
      }
      await kv.put(KEY, next)
      return next
    },
    async forget(folderId) {
      const current = await get()
      const folders = Object.fromEntries(Object.entries(current.liveOnlyFolders).filter(([id]) => id !== folderId))
      const next: Prefs = { ...current, liveOnlyFolders: folders }
      await kv.put(KEY, next)
      return next
    },
  }
}
