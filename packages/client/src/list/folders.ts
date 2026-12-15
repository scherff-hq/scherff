import type { Folder, Prefs } from '../api/schemas'
import type { ApiClient } from '../api-client'
import type { Shown } from '../dom'
import { ui } from '../i18n/ui'
import { applyFrame, isLiveOnly } from '../state'
import type { State } from '../state'

export interface Ask {
  prompt: (text: Shown, initial?: string) => string | null
  confirm: (text: Shown) => boolean
}

export interface FolderActions {
  create: (parentId: string | null) => Promise<void>
  rename: (folder: Folder) => Promise<void>
  remove: (folder: Folder) => Promise<void>
  flag: (folder: Folder, key: 'muted' | 'hidden', next: boolean) => Promise<void>
  setLive: (folderId: string, next: boolean | null) => Promise<void>
  cycleLive: (folderId: string) => Promise<void>
  setGlobalLive: (next: boolean) => Promise<void>
  setPinned: (conversationId: string, pinned: boolean) => Promise<void>
  reload: () => Promise<void>
  guard: (work: () => Promise<void>) => Promise<void>
}

export interface FolderLiveState {
  explicit: boolean | undefined
  effective: boolean
}

export function folderLive(state: State, folderId: string): FolderLiveState {
  return { explicit: state.prefs.liveOnlyFolders[folderId], effective: isLiveOnly(state, folderId) }
}

export function liveStateText(live: FolderLiveState): Shown {
  const label = ui(live.effective ? 'live.state_only' : 'live.state_all')
  return live.explicit === undefined ? ui('live.inherited', { state: label }) : label
}

export function liveTapHint(live: FolderLiveState): Shown {
  if (live.explicit !== undefined) return ui('live.tap_inherit')
  return ui(live.effective ? 'live.tap_show_all' : 'live.tap_live_only')
}

function withPatch(prefs: Prefs, patch: Parameters<ApiClient['setPrefs']>[0]): Prefs {
  const folders = { ...prefs.liveOnlyFolders }
  for (const [id, value] of Object.entries(patch.liveOnlyFolders ?? {})) {
    if (value === null) Reflect.deleteProperty(folders, id)
    else folders[id] = value
  }
  return { ...prefs, liveOnly: patch.liveOnly ?? prefs.liveOnly, pinned: patch.pinned ?? prefs.pinned, liveOnlyFolders: folders }
}

export async function reloadFolders(state: State, api: ApiClient): Promise<void> {
  const folders = await api.folders()
  applyFrame(state, { kind: 'folders', folders: folders.folders, placements: folders.placements })
}

function createPrefsActions(
  state: State,
  api: ApiClient,
  guard: FolderActions['guard'],
): Pick<FolderActions, 'setLive' | 'cycleLive' | 'setGlobalLive' | 'setPinned'> {
  const save = async (patch: Parameters<ApiClient['setPrefs']>[0]): Promise<void> => {
    applyFrame(state, { kind: 'prefs', prefs: withPatch(state.prefs, patch) })
    try {
      applyFrame(state, { kind: 'prefs', prefs: await api.setPrefs(patch) })
    } catch (error) {
      applyFrame(state, { kind: 'prefs', prefs: await api.prefs() })
      throw error
    }
  }
  const setLive = (folderId: string, next: boolean | null): Promise<void> => guard(() => save({ liveOnlyFolders: { [folderId]: next } }))
  return {
    setLive,
    cycleLive(folderId) {
      const live = folderLive(state, folderId)
      return setLive(folderId, live.explicit === undefined ? !live.effective : null)
    },
    setGlobalLive: (next) => guard(() => save({ liveOnly: next })),
    setPinned(conversationId, pinned) {
      const rest = state.prefs.pinned.filter((id) => id !== conversationId)
      return guard(() => save({ pinned: pinned ? [...rest, conversationId] : rest }))
    },
  }
}

export function createFolderActions(state: State, api: ApiClient, ask: Ask, toast: (text: Shown) => void): FolderActions {
  async function guard(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch {
      toast(ui('list.failed'))
    }
  }
  const reload = (): Promise<void> => reloadFolders(state, api)

  return {
    guard,
    reload,
    ...createPrefsActions(state, api, guard),
    async create(parentId) {
      const name = ask.prompt(ui('folder.name_prompt'))?.trim()
      if (name === undefined || name === '') return
      await guard(async () => {
        await api.createFolder({ name, parentId })
        await reload()
      })
    },
    async rename(folder) {
      const name = ask.prompt(ui('folder.rename_prompt'), folder.name)?.trim()
      if (name === undefined || name === '' || name === folder.name) return
      await guard(async () => {
        await api.updateFolder({ id: folder.id, name })
        await reload()
      })
    },
    async remove(folder) {
      if (!ask.confirm(ui('folder.remove_confirm', { name: folder.name }))) return
      await guard(async () => {
        await api.removeFolder(folder.id)
        await reload()
      })
    },
    async flag(folder, key, next) {
      await guard(async () => {
        await api.updateFolder({ id: folder.id, [key]: next })
        await reload()
      })
    },
  }
}
