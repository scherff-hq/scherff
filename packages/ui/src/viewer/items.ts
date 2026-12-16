import { titleOf, ui } from '@scherff/client'
import type { State } from '@scherff/client'

export const RASTER = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export interface ViewerItem {
  fileId: string
  name: string
  sender: string
  at: number
}

export function itemsOf(state: State, conversationId: string): ViewerItem[] {
  const conversation = state.conversations.get(conversationId)
  const title = conversation === undefined ? '' : titleOf(conversation)
  return (state.messages.get(conversationId) ?? [])
    .filter((message) => message.deletedAt === undefined)
    .flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === 'file' && RASTER.has(block.mime)
          ? [{ fileId: block.fileId, name: block.name, sender: message.author.kind === 'user' ? ui('viewer.you') : title, at: message.createdAt }]
          : [],
      ),
    )
}
