import type { FileRef, Message } from '@scherff/sdk'
import type { Keyboard } from '../bot/api'
import { renderBlocks } from './blocks'
import type { RenderContext } from './blocks'
import { keyboard } from './buttons'

export interface RenderedFile extends FileRef {
  caption?: string
}

export interface Rendered {
  parts: string[]
  keyboard: Keyboard
  silent: boolean
  files: RenderedFile[]
}

function filesOf(message: Message): RenderedFile[] {
  return message.blocks.flatMap((block) => {
    if (block.type !== 'file') return []
    const { fileId, name, size, mime, caption } = block
    return [{ fileId, name, size, mime, ...(caption === undefined ? {} : { caption }) }]
  })
}

export function renderMessage(message: Message, ctx: RenderContext): Rendered {
  return {
    parts: renderBlocks(message.blocks, ctx),
    keyboard: keyboard(message.actions, message.blocks, ctx.locale),
    silent: !message.notify,
    files: filesOf(message),
  }
}
