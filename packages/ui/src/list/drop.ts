import { folderOf, isInside, placeConversation, reorderFolder, reparentFolder, shiftFolder } from '@scherff/client'
import type { ArrangeDeps, State } from '@scherff/client'
import type { Folder } from '@scherff/client/schemas'

export type Dragged = { type: 'conversation'; id: string } | { type: 'folder'; id: string }

export type Target = { kind: 'conversation'; id: string } | { kind: 'folder'; id: string; edge: 'before' | 'into' } | { kind: 'root' }

export type Mark = 'drop' | 'before'

export type DropAction =
  | { kind: 'pin'; id: string }
  | { kind: 'place'; id: string; folderId: string | null; beforeId?: string }
  | { kind: 'reorder'; id: string; target: Folder }
  | { kind: 'reparent'; id: string; parentId: string | null }

const BEFORE_SHARE = 0.28

function canEnter(state: State, item: Dragged, folderId: string): boolean {
  return item.type === 'conversation' || (item.id !== folderId && !isInside(state, folderId, item.id))
}

export function edgeOf(item: Dragged, offset: number, height: number): 'before' | 'into' {
  return item.type === 'folder' && offset < height * BEFORE_SHARE ? 'before' : 'into'
}

export function hoverOf(state: State, item: Dragged, target: Target): Mark | undefined {
  if (target.kind === 'root') return 'drop'
  if (target.kind === 'conversation') return item.type === 'conversation' && item.id !== target.id ? 'drop' : undefined
  if (!canEnter(state, item, target.id)) return undefined
  return target.edge === 'before' && item.type === 'folder' ? 'before' : 'drop'
}

function into(state: State, item: Dragged, folderId: string | null): DropAction | undefined {
  if (item.type === 'conversation') return { kind: 'place', id: item.id, folderId }
  if (folderId === null || (item.id !== folderId && !isInside(state, folderId, item.id))) return { kind: 'reparent', id: item.id, parentId: folderId }
  return undefined
}

export function dropOf(state: State, item: Dragged, target: Target): DropAction | undefined {
  if (target.kind === 'root') return into(state, item, null)
  if (target.kind === 'conversation') {
    if (item.type !== 'conversation' || item.id === target.id) return undefined
    if (state.prefs.pinned.includes(target.id)) return { kind: 'pin', id: item.id }
    return { kind: 'place', id: item.id, folderId: folderOf(state, target.id), beforeId: target.id }
  }
  const folder = state.folders.find((candidate) => candidate.id === target.id)
  if (target.edge === 'before' && item.type === 'folder' && folder !== undefined && canEnter(state, item, target.id))
    return { kind: 'reorder', id: item.id, target: folder }
  return into(state, item, target.id)
}

export async function perform(deps: ArrangeDeps, action: DropAction): Promise<void> {
  if (action.kind === 'pin') return deps.actions.setPinned(action.id, true)
  if (action.kind === 'place') return placeConversation(deps, action.id, action.folderId, action.beforeId)
  if (action.kind === 'reorder') return reorderFolder(deps, action.id, action.target)
  return reparentFolder(deps, action.id, action.parentId)
}

export function arranger(deps: ArrangeDeps): {
  moveConversation: (id: string, folderId: string | null) => Promise<void>
  moveFolder: (id: string, parentId: string | null) => Promise<void>
  shiftFolder: (id: string, step: -1 | 1) => Promise<void>
} {
  return {
    moveConversation: (id, folderId) => placeConversation(deps, id, folderId),
    moveFolder: (id, parentId) => reparentFolder(deps, id, parentId),
    shiftFolder: (id, step) => shiftFolder(deps, id, step),
  }
}
