import type { CallbackView, MessageView } from './updates'

export interface Gate {
  chatId: number
  ownerId: number
}

export function ownsMessage(gate: Gate, message: MessageView): boolean {
  return message.from?.id === gate.ownerId && message.chat.id === gate.chatId
}

export function ownsTap(gate: Gate, callback: CallbackView): boolean {
  return callback.from.id === gate.ownerId && callback.message?.chat.id === gate.chatId
}
