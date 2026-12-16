import { t } from '@scherff/sdk/browser'
import type { Block, Locale, Message } from '@scherff/sdk/browser'
import { ui } from '../i18n/ui'
import { lastMessageOf } from '../state'
import type { State } from '../state'

const PREVIEW_LIMIT = 140
const CLIP = '\u{1F4CE}'
const MARKS = /[`*_#>|]/g
const BLANK = /[\s|\-:]/g

function line(text: string): string {
  const first = text.split('\n').find((item) => item.replace(BLANK, '') !== '') ?? ''
  return first.replace(MARKS, '').replace(/\s+/g, ' ').trim()
}

function textOf(block: Block, locale: Locale): string {
  switch (block.type) {
    case 'markdown':
    case 'code':
    case 'screen':
      return line(block.text)
    case 'table':
      return line(block.header.join(' '))
    case 'question':
      return line(block.question)
    case 'permission':
      return line(block.description)
    case 'file':
      return line(block.caption ?? '') || `${CLIP} ${block.name}`
    case 'notice':
      return line(t(locale, block.code, block.params))
    default:
      return ''
  }
}

function previewText(message: Message, locale: Locale): string {
  if (message.deletedAt !== undefined) return ui('list.deleted_message')
  for (const block of message.blocks) {
    const text = textOf(block, locale)
    if (text !== '') return text
  }
  return ''
}

export function listPreviewOf(state: State, conversationId: string): string {
  const message = lastMessageOf(state, conversationId)
  return message === undefined ? '' : Array.from(previewText(message, state.locale)).slice(0, PREVIEW_LIMIT).join('')
}
