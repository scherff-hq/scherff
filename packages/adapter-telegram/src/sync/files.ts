import { sniffImage } from '@scherff/sdk'
import type { FileContent, Locale } from '@scherff/sdk'
import type { BotApi } from '../bot/api'
import { TelegramError } from '../bot/errors'
import { ui } from '../i18n/ui'
import { clipEscaped, renderPre } from '../render/html'

const INLINE_OUTPUT_LIMIT = 3000
const MESSAGE_LIMIT = 4096
const CAPTION_LIMIT = 1024
const SUMMARY_LIMIT = 600
const PHOTO_LIMIT = 10 * 1024 * 1024

export interface ToolResultInput {
  output: string
  tool?: string
  summary: string
  isError: boolean
  locale: Locale
}

export type FormattedToolResult = { html: string } | { file: { name: string; content: string }; caption: string }

function fileName(tool: string | undefined): string {
  if (tool === undefined || tool === '') return 'output.txt'
  return `${tool.replace(/[^\w.-]/g, '_')}-output.txt`
}

export function formatToolResult(input: ToolResultInput): FormattedToolResult {
  const { output, locale } = input
  const prefix = input.isError ? '❌ ' : ''
  if (output.length <= INLINE_OUTPUT_LIMIT) {
    const html = prefix + renderPre(output === '' ? ui(locale, 'tool.empty') : output)
    if (html.length <= MESSAGE_LIMIT) return { html }
  }
  const lines = String(output.split('\n').length)
  const summary = clipEscaped(input.summary, SUMMARY_LIMIT)
  return {
    file: { name: fileName(input.tool), content: output },
    caption: prefix + ui(locale, 'tool.output_caption', { summary, lines }),
  }
}

export interface FileTarget {
  chatId: number
  threadId: number
  silent: boolean
}

export interface FileToSend {
  name: string
  caption?: string
}

function captionOf(file: FileToSend): { caption: string } | Record<string, never> {
  return file.caption === undefined || file.caption === '' ? {} : { caption: clipEscaped(file.caption, CAPTION_LIMIT) }
}

function rejectedPhoto(error: unknown): boolean {
  return error instanceof TelegramError && error.status === 400
}

export async function sendFile(api: BotApi, target: FileTarget, file: FileToSend, content: FileContent): Promise<number> {
  const params = { chatId: target.chatId, threadId: target.threadId, silent: target.silent, name: file.name, bytes: content.bytes, ...captionOf(file) }
  if (sniffImage(content.bytes) !== undefined && content.bytes.length <= PHOTO_LIMIT) {
    try {
      return await api.sendPhoto(params)
    } catch (error) {
      if (!rejectedPhoto(error)) throw error
    }
  }
  return api.sendDocument(params)
}

export async function sendToolOutput(api: BotApi, target: FileTarget, name: string, content: string, caption: string): Promise<number> {
  return api.sendDocument({
    chatId: target.chatId,
    threadId: target.threadId,
    silent: target.silent,
    name,
    bytes: new TextEncoder().encode(content),
    caption,
  })
}
