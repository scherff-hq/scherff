import { canOpenBeside, openBeside, openPanes, data, folderLive, folderOf, isInside, kids, titleOf, ui } from '@scherff/client'
import type { FolderActions, Shown, State } from '@scherff/client'
import type { Conversation } from '@scherff/sdk/browser'
import type { Folder } from '@scherff/client/schemas'
import { serverChatItems } from '../chat/serverMenu'
import type { ServerMenuDeps } from '../chat/serverMenu'
import type { arranger } from './drop'
import type { MenuApi, MenuItem } from './menuTypes'
import type { Point } from './press'

export interface MenuDeps {
  state: State
  menu: MenuApi
  arrange: ReturnType<typeof arranger>
  actions: FolderActions
  beside: boolean
  server: ServerMenuDeps
}

function choices(state: State, exclude: string | undefined, current: string | null, pick: (folderId: string | null) => void): MenuItem[] {
  const items: MenuItem[] = [
    {
      label: ui('list.ungrouped'),
      current: current === null,
      run: () => {
        pick(null)
      },
    },
  ]
  const walk = (parentId: string | null, depth: number): void => {
    for (const folder of kids(state, parentId)) {
      if (exclude !== undefined && (folder.id === exclude || isInside(state, folder.id, exclude))) continue
      items.push({
        label: data(folder.name),
        indent: depth,
        current: current === folder.id,
        run: () => {
          pick(folder.id)
        },
      })
      walk(folder.id, depth + 1)
    }
  }
  walk(null, 0)
  return items
}

export function conversationMenu(deps: MenuDeps, conversation: Conversation, at: Point): void {
  const { state, menu, arrange, actions } = deps
  const pinned = state.prefs.pinned.includes(conversation.id)
  const current = folderOf(state, conversation.id)
  const title: Shown = data(titleOf(conversation))
  const open = openPanes(state).includes(conversation.id)
  const beside: MenuItem[] = [
    {
      label: ui('pane.beside'),
      disabled: !canOpenBeside(state, conversation.id),
      run: () => {
        openBeside(state, conversation.id)
      },
    },
  ]
  menu.show(at, title, [
    ...(deps.beside && !open ? beside : []),
    {
      label: ui('folder.move'),
      keep: true,
      run: () => {
        menu.show(
          at,
          ui('folder.move'),
          choices(state, undefined, current, (folderId) => void arrange.moveConversation(conversation.id, folderId)),
          {
            back: () => {
              conversationMenu(deps, conversation, at)
            },
          },
        )
      },
    },
    { label: ui(pinned ? 'conversation.unpin' : 'conversation.pin'), run: () => void actions.setPinned(conversation.id, !pinned) },
    ...serverChatItems(deps.server, conversation.id, at, () => {
      conversationMenu(deps, conversation, at)
    }),
  ])
}

export function folderMenu(deps: MenuDeps, folder: Folder, at: Point): void {
  const { state, menu, arrange, actions } = deps
  const live = folderLive(state, folder.id)
  const siblings = kids(state, folder.parentId)
  const first = siblings[0]?.id === folder.id
  const last = siblings.at(-1)?.id === folder.id
  menu.show(at, data(folder.name), [
    {
      label: ui('folder.move'),
      keep: true,
      run: () => {
        menu.show(
          at,
          ui('folder.move'),
          choices(state, folder.id, folder.parentId, (parentId) => void arrange.moveFolder(folder.id, parentId)),
          {
            back: () => {
              folderMenu(deps, folder, at)
            },
          },
        )
      },
    },
    { label: ui('folder.up'), disabled: first, run: () => void arrange.shiftFolder(folder.id, -1) },
    { label: ui('folder.down'), disabled: last, run: () => void arrange.shiftFolder(folder.id, 1) },
    { label: ui('live.only'), current: live.explicit === true, run: () => void actions.setLive(folder.id, true) },
    { label: ui('live.all'), current: live.explicit === false, run: () => void actions.setLive(folder.id, false) },
    { label: ui('live.inherit'), current: live.explicit === undefined, run: () => void actions.setLive(folder.id, null) },
    { label: ui('folder.sub'), run: () => void actions.create(folder.id) },
    { label: ui('folder.rename'), run: () => void actions.rename(folder) },
    { label: ui(folder.muted === true ? 'folder.unmute' : 'folder.mute'), run: () => void actions.flag(folder, 'muted', folder.muted !== true) },
    { label: ui('folder.hide'), run: () => void actions.flag(folder, 'hidden', true) },
    { label: ui('folder.remove'), danger: true, run: () => void actions.remove(folder) },
  ])
}
