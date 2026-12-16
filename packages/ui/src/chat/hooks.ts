import { createContext, useContext } from 'react'
import type { Block, Message } from '@scherff/sdk/browser'
import type { Box } from '../viewer/zoom'

export interface ChatHooks {
  reply: (message: Message) => void
  edit: (message: Message) => void
  openImage: (message: Message, block: Extract<Block, { type: 'file' }>, from?: Box) => void
  jump: (id: string) => void
  run: ((line: string) => void) | undefined
  flashed: string | undefined
}

export const noHooks: ChatHooks = {
  reply: () => undefined,
  edit: () => undefined,
  openImage: () => undefined,
  jump: () => undefined,
  run: undefined,
  flashed: undefined,
}

export const ChatHooksContext = createContext<ChatHooks>(noHooks)

export function useChatHooks(): ChatHooks {
  return useContext(ChatHooksContext)
}
