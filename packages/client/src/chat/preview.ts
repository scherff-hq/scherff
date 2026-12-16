import { t } from '@scherff/sdk/browser'
import type { Block, Locale, Message } from '@scherff/sdk/browser'

const PREVIEW_MAX = 140
const MARKUP = /[`*_#>|~]/g

function firstLine(text: string): string {
  const line = text.split('\n').find((candidate) => candidate.replace(/[\s|\-:]/g, '') !== '') ?? ''
  return line.replace(MARKUP, '').replace(/\s+/g, ' ').trim()
}

function blockText(block: Block, locale: Locale): string {
  switch (block.type) {
    case 'markdown':
    case 'code':
    case 'screen':
      return firstLine(block.text)
    case 'file':
      return block.caption ?? block.name
    case 'notice':
      return t(locale, block.code, block.params)
    case 'question':
      return block.question
    case 'permission':
      return block.description
    case 'table':
      return block.header.join(' ')
    default:
      return ''
  }
}

export function previewOf(message: Message, locale: Locale): string {
  const text = message.blocks.map((block) => blockText(block, locale)).find((candidate) => candidate !== '') ?? ''
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text
}

export function editableText(message: Message): string {
  return message.blocks.flatMap((block) => (block.type === 'markdown' ? [block.text] : [])).join('\n\n')
}
