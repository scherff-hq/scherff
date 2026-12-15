import { t } from '@scherff/sdk'
import type { Ulid } from '@scherff/sdk'
import { TelegramError } from '../bot/errors'
import { ui } from '../i18n/ui'
import { say, sendIntent } from './env'
import type { InboundEnv } from './env'
import type { FileView, MessageView } from './updates'

const MAX_FILE_BYTES = 20 * 1024 * 1024

interface Attachment {
  fileId: string
  size?: number
  name: string
  image: boolean
}

function plain(name: string | undefined): string | undefined {
  const base = name?.split(/[\\/]/).pop()?.trim()
  return base === undefined || base === '' ? undefined : base
}

function attachment(file: FileView, name: string, image = false): Attachment {
  return { fileId: file.file_id, name, image, ...(file.file_size === undefined ? {} : { size: file.file_size }) }
}

function audioExtension(file: FileView): string {
  const mime = file.mime_type ?? ''
  if (mime.includes('ogg')) return 'ogg'
  if (mime.includes('mp4') || mime.includes('m4a') || mime.includes('aac')) return 'm4a'
  return 'mp3'
}

function stickerExtension(file: MessageView['sticker']): string {
  if (file?.is_animated === true) return 'tgs'
  return file?.is_video === true ? 'webm' : 'webp'
}

function biggest(sizes: FileView[]): FileView | undefined {
  return sizes.reduce<FileView | undefined>((best, size) => (best === undefined || (size.file_size ?? 0) >= (best.file_size ?? 0) ? size : best), undefined)
}

export function attachmentOf(message: MessageView): Attachment | undefined {
  const { photo, document, voice, audio, video, video_note: note, animation, sticker } = message
  const photoFile = photo === undefined ? undefined : biggest(photo)
  if (photoFile !== undefined) return attachment(photoFile, `photo-${photoFile.file_unique_id}.jpg`, true)
  if (document !== undefined) return attachment(document, plain(document.file_name) ?? `document-${document.file_unique_id}`)
  if (voice !== undefined) return attachment(voice, `voice-${voice.file_unique_id}.ogg`)
  if (audio !== undefined) return attachment(audio, plain(audio.file_name) ?? `audio-${audio.file_unique_id}.${audioExtension(audio)}`)
  if (video !== undefined) return attachment(video, plain(video.file_name) ?? `video-${video.file_unique_id}.mp4`)
  if (note !== undefined) return attachment(note, `video_note-${note.file_unique_id}.mp4`)
  if (animation !== undefined) return attachment(animation, plain(animation.file_name) ?? `animation-${animation.file_unique_id}.mp4`)
  if (sticker !== undefined) return attachment(sticker, `sticker-${sticker.file_unique_id}.${stickerExtension(sticker)}`)
  return undefined
}

function mapsLink(latitude: number, longitude: number): string {
  return `https://www.google.com/maps?q=${String(latitude)},${String(longitude)}`
}

export function locationText(env: InboundEnv, message: MessageView): string | undefined {
  const { venue, location, contact } = message
  if (venue !== undefined) {
    const { latitude: lat, longitude: lon } = venue.location
    return ui(env.locale, 'media.venue', { title: venue.title, address: venue.address, lat: String(lat), lon: String(lon), link: mapsLink(lat, lon) })
  }
  if (location !== undefined) {
    return ui(env.locale, 'media.location', {
      lat: String(location.latitude),
      lon: String(location.longitude),
      link: mapsLink(location.latitude, location.longitude),
    })
  }
  if (contact === undefined) return undefined
  const name = [contact.first_name, contact.last_name].filter((part) => part !== undefined && part !== '').join(' ')
  return ui(env.locale, 'media.contact', { name, phone: contact.phone_number })
}

async function fetchBytes(env: InboundEnv, found: Attachment): Promise<Uint8Array<ArrayBuffer> | 'too_large'> {
  if (found.size !== undefined && found.size > MAX_FILE_BYTES) return 'too_large'
  const remote = await env.api.getFile(found.fileId)
  if (remote.size !== undefined && remote.size > MAX_FILE_BYTES) return 'too_large'
  const bytes = await env.api.download(remote.filePath)
  return bytes.byteLength > MAX_FILE_BYTES ? 'too_large' : new Uint8Array(bytes)
}

export async function handleFile(env: InboundEnv, message: MessageView, threadId: number, conversationId: Ulid, found: Attachment): Promise<void> {
  let bytes: Uint8Array<ArrayBuffer> | 'too_large'
  try {
    bytes = await fetchBytes(env, found)
  } catch (error) {
    if (!(error instanceof TelegramError)) throw error
    env.ctx.log({ level: 'warn', message: 'telegram file download failed', data: { method: error.method, status: error.status } })
    await say(env, threadId, t(env.locale, 'file_failed'))
    return
  }
  if (bytes === 'too_large') {
    await say(env, threadId, t(env.locale, 'file_too_large', { max: MAX_FILE_BYTES }))
    return
  }
  const caption = message.caption === undefined || message.caption === '' ? {} : { caption: message.caption }
  await sendIntent(env, threadId, { type: 'uploadFile', conversationId, name: found.name, bytes, image: found.image, ...caption }, message.message_id)
}
