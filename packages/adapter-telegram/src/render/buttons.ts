import { labelText } from '@scherff/sdk'
import type { ActionButton, Block, Locale } from '@scherff/sdk'
import type { InlineButton, Keyboard } from '../bot/api'

const CALLBACK_LIMIT = 64

function checked(button: ActionButton, blocks: Block[]): boolean {
  const { action } = button
  if (action.type !== 'question.toggle') return false
  return blocks.some(
    (block) => block.type === 'question' && block.askId === action.askId && block.index === action.index && block.selected.includes(action.option),
  )
}

function toButton(button: ActionButton, blocks: Block[], locale: Locale): InlineButton {
  const data = `b:${button.id}`
  if (Buffer.byteLength(data) > CALLBACK_LIMIT) throw new Error(`callback data is longer than ${String(CALLBACK_LIMIT)} bytes`)
  const text = labelText(locale, button.label)
  return { text: checked(button, blocks) ? `✓ ${text}` : text, data }
}

export function keyboard(actions: ActionButton[][], blocks: Block[], locale: Locale): Keyboard {
  return actions.map((row) => row.map((button) => toButton(button, blocks, locale)))
}
