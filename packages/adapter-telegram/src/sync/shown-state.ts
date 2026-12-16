import type { Message } from '@scherff/sdk'

const KEEP_MESSAGES = 500

export interface ShownState {
  note(message: Message): void
  unchanged(message: Message): boolean
}

function shownOf(message: Message): string {
  return JSON.stringify([message.blocks, message.actions, message.editedAt, message.deletedAt])
}

function onlyDeliveryCanHaveChanged(message: Message): boolean {
  return message.author.kind === 'user' && message.editedAt === undefined && message.deletedAt === undefined
}

export function createShownState(): ShownState {
  const shown = new Map<string, string>()
  return {
    note(message) {
      if (message.delivery === undefined) return
      shown.delete(message.id)
      shown.set(message.id, shownOf(message))
      if (shown.size > KEEP_MESSAGES) shown.delete(shown.keys().next().value ?? '')
    },
    unchanged(message) {
      if (message.delivery === undefined) return false
      const before = shown.get(message.id)
      const same = before === undefined ? onlyDeliveryCanHaveChanged(message) : before === shownOf(message)
      this.note(message)
      return same
    },
  }
}
