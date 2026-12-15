import { z } from 'zod'
import { createTransport } from './transport'
import type { Transport, TransportConfig } from './transport'

interface CallbackButton {
  text: string
  data: string
}

interface UrlButton {
  text: string
  url: string
}

export type InlineButton = CallbackButton | UrlButton

export type Keyboard = InlineButton[][]

interface SendMessageParams {
  chatId: number
  text: string
  threadId?: number
  silent?: boolean
  keyboard?: Keyboard
  noPreview?: boolean
}

interface EditMessageParams {
  chatId: number
  messageId: number
  text: string
  keyboard?: Keyboard | null
}

interface SendFileParams {
  chatId: number
  name: string
  bytes: Uint8Array
  threadId?: number
  caption?: string
  silent?: boolean
}

interface RemoteFile {
  filePath: string
  size?: number
}

interface GetUpdatesParams {
  offset?: number
  timeoutSeconds: number
  allowedUpdates: string[]
  signal?: AbortSignal
}

const updateSchema = z.looseObject({ update_id: z.number().int() })

export type TelegramUpdate = z.output<typeof updateSchema>

export interface BotApi {
  sendMessage(params: SendMessageParams): Promise<number>
  editMessageText(params: EditMessageParams): Promise<void>
  editReplyMarkup(chatId: number, messageId: number, keyboard: Keyboard): Promise<void>
  deleteMessage(chatId: number, messageId: number): Promise<void>
  sendDocument(params: SendFileParams): Promise<number>
  sendPhoto(params: SendFileParams): Promise<number>
  getFile(fileId: string): Promise<RemoteFile>
  download(filePath: string): Promise<Uint8Array>
  createForumTopic(chatId: number, title: string): Promise<number>
  editForumTopic(chatId: number, threadId: number, title: string): Promise<void>
  closeForumTopic(chatId: number, threadId: number): Promise<void>
  reopenForumTopic(chatId: number, threadId: number): Promise<void>
  pinChatMessage(chatId: number, messageId: number): Promise<void>
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>
  setMyCommands(commands: { command: string; description: string }[]): Promise<void>
  deleteWebhook(): Promise<void>
  getUpdates(params: GetUpdatesParams): Promise<TelegramUpdate[]>
}

export type BotApiConfig = TransportConfig

const sentSchema = z.object({ message_id: z.number().int() })
const topicSchema = z.object({ message_thread_id: z.number().int() })
const fileSchema = z.object({ file_path: z.string().min(1), file_size: z.number().optional() })
const updatesSchema = z.array(updateSchema)

const TOPIC_TITLE_LIMIT = 128

const clipTitle = (title: string): string => Array.from(title).slice(0, TOPIC_TITLE_LIMIT).join('')

function markup(keyboard: Keyboard): { inline_keyboard: Record<string, string>[][] } {
  return {
    inline_keyboard: keyboard.map((row) =>
      row.map((button) => ('url' in button ? { text: button.text, url: button.url } : { text: button.text, callback_data: button.data })),
    ),
  }
}

function fileForm(kind: 'document' | 'photo', params: SendFileParams): FormData {
  const form = new FormData()
  form.set('chat_id', String(params.chatId))
  if (params.threadId !== undefined) form.set('message_thread_id', String(params.threadId))
  if (params.caption !== undefined) {
    form.set('caption', params.caption)
    form.set('parse_mode', 'HTML')
  }
  if (params.silent === true) form.set('disable_notification', 'true')
  form.set(kind, new Blob([params.bytes.slice()]), params.name)
  return form
}

function messageMethods(
  net: Transport,
): Pick<BotApi, 'sendMessage' | 'editMessageText' | 'editReplyMarkup' | 'deleteMessage' | 'answerCallbackQuery' | 'pinChatMessage'> {
  return {
    async sendMessage(params) {
      const sent = await net.parsed(
        'sendMessage',
        {
          chat_id: params.chatId,
          text: params.text,
          parse_mode: 'HTML',
          disable_notification: params.silent ?? false,
          ...(params.threadId === undefined ? {} : { message_thread_id: params.threadId }),
          ...(params.keyboard === undefined ? {} : { reply_markup: markup(params.keyboard) }),
          ...(params.noPreview === true ? { link_preview_options: { is_disabled: true } } : {}),
        },
        sentSchema,
      )
      return sent.message_id
    },
    editMessageText(params) {
      return net.swallowing('not_modified', 'editMessageText', {
        chat_id: params.chatId,
        message_id: params.messageId,
        text: params.text,
        parse_mode: 'HTML',
        ...(params.keyboard === undefined ? {} : { reply_markup: markup(params.keyboard ?? []) }),
      })
    },
    editReplyMarkup(chatId, messageId, keyboard) {
      return net.swallowing('not_modified', 'editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: markup(keyboard) })
    },
    deleteMessage(chatId, messageId) {
      return net.swallowing('undeletable', 'deleteMessage', { chat_id: chatId, message_id: messageId })
    },
    async answerCallbackQuery(callbackQueryId, text) {
      await net.call('answerCallbackQuery', { callback_query_id: callbackQueryId, ...(text === undefined ? {} : { text }) })
    },
    async pinChatMessage(chatId, messageId) {
      await net.call('pinChatMessage', { chat_id: chatId, message_id: messageId, disable_notification: true })
    },
  }
}

function fileMethods(net: Transport): Pick<BotApi, 'sendDocument' | 'sendPhoto' | 'getFile' | 'download'> {
  return {
    async sendDocument(params) {
      return (await net.parsed('sendDocument', fileForm('document', params), sentSchema)).message_id
    },
    async sendPhoto(params) {
      return (await net.parsed('sendPhoto', fileForm('photo', params), sentSchema)).message_id
    },
    async getFile(fileId) {
      const file = await net.parsed('getFile', { file_id: fileId }, fileSchema)
      return { filePath: file.file_path, ...(file.file_size === undefined ? {} : { size: file.file_size }) }
    },
    download: (filePath) => net.download(filePath),
  }
}

function topicMethods(net: Transport): Pick<BotApi, 'createForumTopic' | 'editForumTopic' | 'closeForumTopic' | 'reopenForumTopic'> {
  return {
    async createForumTopic(chatId, title) {
      const topic = await net.parsed('createForumTopic', { chat_id: chatId, name: clipTitle(title) }, topicSchema)
      return topic.message_thread_id
    },
    editForumTopic(chatId, threadId, title) {
      return net.swallowing('not_modified', 'editForumTopic', { chat_id: chatId, message_thread_id: threadId, name: clipTitle(title) })
    },
    closeForumTopic(chatId, threadId) {
      return net.swallowing('not_modified', 'closeForumTopic', { chat_id: chatId, message_thread_id: threadId })
    },
    reopenForumTopic(chatId, threadId) {
      return net.swallowing('not_modified', 'reopenForumTopic', { chat_id: chatId, message_thread_id: threadId })
    },
  }
}

function pollMethods(net: Transport): Pick<BotApi, 'setMyCommands' | 'deleteWebhook' | 'getUpdates'> {
  return {
    async setMyCommands(commands) {
      await net.call('setMyCommands', { commands })
    },
    async deleteWebhook() {
      await net.call('deleteWebhook', {})
    },
    getUpdates(params) {
      return net.parsed(
        'getUpdates',
        {
          timeout: params.timeoutSeconds,
          allowed_updates: params.allowedUpdates,
          ...(params.offset === undefined ? {} : { offset: params.offset }),
        },
        updatesSchema,
        params.signal,
      )
    },
  }
}

export function createBotApi(config: BotApiConfig): BotApi {
  const net = createTransport(config)
  return { ...messageMethods(net), ...fileMethods(net), ...topicMethods(net), ...pollMethods(net) }
}
