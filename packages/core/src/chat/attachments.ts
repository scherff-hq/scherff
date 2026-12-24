import type { Block, NoticeCode } from '@scherff/sdk'
import type { FileRepo } from '../store/files'

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const BINARY_TYPES = /^(?:image|audio|video)\/|^application\/(?:pdf|zip|gzip)$/
const IMAGE_MAX_BYTES = 5 * 1024 * 1024
const TEXT_MAX_BYTES = 200 * 1024

export type FileBlock = Extract<Block, { type: 'file' }>

export type Attachment =
  | { kind: 'image'; mime: string; data: string }
  | { kind: 'text'; text: string }
  | { kind: 'refused'; code: Extract<NoticeCode, 'chat_file_unsupported' | 'chat_file_too_large'> }
  | { kind: 'gone' }

function textOf(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) return undefined
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

export async function attachmentOf(files: FileRepo, ref: FileBlock): Promise<Attachment> {
  const image = IMAGE_TYPES.has(ref.mime)
  if (image && ref.size > IMAGE_MAX_BYTES) return { kind: 'refused', code: 'chat_file_too_large' }
  if (!image && BINARY_TYPES.test(ref.mime)) return { kind: 'refused', code: 'chat_file_unsupported' }
  const content = await files.read(ref.fileId)
  if (content === undefined) return { kind: 'gone' }
  if (image) return { kind: 'image', mime: ref.mime, data: Buffer.from(content.bytes).toString('base64') }
  const text = textOf(content.bytes)
  if (text === undefined) return { kind: 'refused', code: 'chat_file_unsupported' }
  return content.bytes.byteLength > TEXT_MAX_BYTES ? { kind: 'refused', code: 'chat_file_too_large' } : { kind: 'text', text }
}
