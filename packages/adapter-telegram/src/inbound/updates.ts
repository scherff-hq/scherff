import { z } from 'zod'
import type { TelegramUpdate } from '../bot/api'

const id = z.number().int()

const user = z.looseObject({ id })
const chat = z.looseObject({ id })

const file = z.looseObject({
  file_id: z.string().min(1),
  file_unique_id: z.string().min(1),
  file_size: id.optional(),
  file_name: z.string().optional(),
  mime_type: z.string().optional(),
})

const sticker = file.extend({ is_animated: z.boolean().optional(), is_video: z.boolean().optional() })

const button = z.looseObject({ text: z.string(), callback_data: z.string().optional(), url: z.string().optional() })

const markup = z.looseObject({ inline_keyboard: z.array(z.array(button)) })

const coordinates = z.looseObject({ latitude: z.number(), longitude: z.number() })

const replied = z.looseObject({
  message_id: id,
  reply_markup: markup.optional().catch(undefined),
})

const message = z.looseObject({
  message_id: id,
  chat,
  from: user.optional(),
  message_thread_id: id.optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  photo: z.array(file).optional(),
  document: file.optional(),
  voice: file.optional(),
  audio: file.optional(),
  video: file.optional(),
  video_note: file.optional(),
  animation: file.optional(),
  sticker: sticker.optional(),
  location: coordinates.optional(),
  venue: z.looseObject({ location: coordinates, title: z.string(), address: z.string() }).optional(),
  contact: z.looseObject({ phone_number: z.string(), first_name: z.string(), last_name: z.string().optional() }).optional(),
  reply_to_message: replied.optional().catch(undefined),
})

const callback = z.looseObject({
  id: z.string().min(1),
  from: user,
  data: z.string().optional(),
  message: z
    .looseObject({ message_id: id, chat, message_thread_id: id.optional(), reply_markup: markup.optional().catch(undefined) })
    .optional()
    .catch(undefined),
})

export type FileView = z.output<typeof file>
export type MessageView = z.output<typeof message>
export type RepliedView = z.output<typeof replied>
export type CallbackView = z.output<typeof callback>

export type Incoming = { kind: 'message'; message: MessageView } | { kind: 'edit'; message: MessageView } | { kind: 'tap'; callback: CallbackView }

export function parseUpdate(update: TelegramUpdate): Incoming | undefined {
  const fresh = message.safeParse(update.message)
  if (fresh.success) return { kind: 'message', message: fresh.data }
  const edit = message.safeParse(update.edited_message)
  if (edit.success) return { kind: 'edit', message: edit.data }
  const tap = callback.safeParse(update.callback_query)
  return tap.success ? { kind: 'tap', callback: tap.data } : undefined
}
