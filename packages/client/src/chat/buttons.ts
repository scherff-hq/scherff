import type { ActionButton, Locale, Message } from '@scherff/sdk/browser'
import { data } from '../dom'
import type { Shown } from '../dom'
import { notice } from '../format'

export interface ButtonView {
  button: ActionButton
  text: Shown
  on: boolean
}

function chosen(message: Message): Set<string> {
  const keys = new Set<string>()
  for (const block of message.blocks) {
    if (block.type !== 'question') continue
    for (const option of block.selected) keys.add(`${block.askId}:${String(block.index)}:${String(option)}`)
  }
  return keys
}

function pressed(button: ActionButton, picked: Set<string>): boolean {
  const { action } = button
  return action.type === 'question.toggle' && picked.has(`${action.askId}:${String(action.index)}:${String(action.option)}`)
}

function textOf(locale: Locale, button: ActionButton): Shown {
  const { label } = button
  return 'text' in label ? data(label.text) : notice(locale, label.code, label.params)
}

export function buttonRows(locale: Locale, message: Message): ButtonView[][] {
  const picked = chosen(message)
  return message.actions
    .filter((row) => row.length > 0)
    .map((row) => row.map((button) => ({ button, text: textOf(locale, button), on: pressed(button, picked) })))
}
