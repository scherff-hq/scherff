import type { Folder } from '../api/schemas'
import type { ApiClient } from '../api-client'
import type { FolderActions } from './folders'
import { inFolder, kids } from './model'
import type { State } from '../state'

export interface ArrangeDeps {
  state: State
  api: ApiClient
  actions: FolderActions
}

export async function placeConversation(deps: ArrangeDeps, id: string, folderId: string | null, beforeId?: string): Promise<void> {
  const { state, api, actions } = deps
  await actions.guard(async () => {
    if (state.prefs.pinned.includes(id)) await actions.setPinned(id, false)
    if (folderId === null) {
      await api.arrangeFolders({ placements: [{ conversationId: id, folderId: null, order: 0 }], folders: [] })
    } else {
      const list = inFolder(state, folderId).filter((conversation) => conversation.id !== id)
      const found = beforeId === undefined ? -1 : list.findIndex((conversation) => conversation.id === beforeId)
      const at = found < 0 ? list.length : found
      const ordered = [...list.slice(0, at), { id }, ...list.slice(at)]
      const placements = ordered.flatMap((item, order) => {
        const placed = state.placements.find((placement) => placement.conversationId === item.id)
        return item.id === id || placed?.order !== order || placed.folderId !== folderId ? [{ conversationId: item.id, folderId, order }] : []
      })
      await api.arrangeFolders({ placements, folders: [] })
    }
    await actions.reload()
  })
}

export async function reparentFolder(deps: ArrangeDeps, id: string, parentId: string | null): Promise<void> {
  await deps.actions.guard(async () => {
    await deps.api.updateFolder({ id, parentId })
    await deps.actions.reload()
  })
}

export async function reorderFolder(deps: ArrangeDeps, id: string, target: Folder): Promise<void> {
  const { state, api, actions } = deps
  await actions.guard(async () => {
    const list = kids(state, target.parentId).filter((folder) => folder.id !== id)
    const found = list.findIndex((folder) => folder.id === target.id)
    const ordered = [...list.slice(0, found), { id, order: undefined }, ...list.slice(found)]
    const folders = ordered.flatMap((item, order) => {
      if (item.id === id) return [{ id, order, parentId: target.parentId }]
      return item.order === order ? [] : [{ id: item.id, order }]
    })
    await api.arrangeFolders({ placements: [], folders })
    await actions.reload()
  })
}

export async function shiftFolder(deps: ArrangeDeps, id: string, step: -1 | 1): Promise<void> {
  const { state, api, actions } = deps
  const parentId = state.folders.find((folder) => folder.id === id)?.parentId
  if (parentId === undefined) return
  const list = kids(state, parentId)
  const at = list.findIndex((folder) => folder.id === id)
  const to = at + step
  if (at < 0 || to < 0 || to >= list.length) return
  const ordered = [...list]
  ordered.splice(to, 0, ...ordered.splice(at, 1))
  await actions.guard(async () => {
    const folders = ordered.flatMap((folder, order) => (folder.order === order ? [] : [{ id: folder.id, order }]))
    await api.arrangeFolders({ placements: [], folders })
    await actions.reload()
  })
}
