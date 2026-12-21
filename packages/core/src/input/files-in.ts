import { randomUUID } from 'node:crypto'
import { FILE_CHUNK_BYTES, FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import type { HubSession } from '../sessions/directory'
import { failureOf, say } from './common'
import type { InputDeps, Refusal } from './common'

const NAME_MAX = 256

export function inboundFileLine(path: string, image: boolean, caption: string | undefined): string {
  const line = `Sent ${image ? 'an image' : 'a file'}: ${path}`
  return caption === undefined || caption === '' ? line : `${line}\nCaption: ${caption}`
}

export function inboundFilesText(files: { path: string; image: boolean }[], caption: string | undefined): string {
  return files.map(({ path, image }, at) => inboundFileLine(path, image, at === files.length - 1 ? caption : undefined)).join('\n')
}

export function mimeOf(name: string): string {
  const type = Bun.file(name).type.split(';')[0]
  return type === undefined || type === '' ? 'application/octet-stream' : type
}

export async function putFile(deps: InputDeps, s: HubSession, name: string, bytes: Uint8Array): Promise<string | Refusal> {
  const transferId = randomUUID()
  const sent = name.length > NAME_MAX ? name.slice(-NAME_MAX) : name
  try {
    for (let offset = 0; ; offset += FILE_CHUNK_BYTES) {
      const chunk = bytes.subarray(offset, offset + FILE_CHUNK_BYTES)
      const last = offset + FILE_CHUNK_BYTES >= bytes.length
      const reply = await deps.command(s.machineId, 'filePut', {
        tag: s.tag,
        transferId,
        name: sent,
        offset,
        data: Buffer.from(chunk).toString('base64'),
        ...(last ? { done: true } : {}),
      })
      if (!last) continue
      if (reply.path === undefined || reply.path === '') return { ok: false, code: 'file_failed' }
      return reply.path
    }
  } catch (e) {
    const refusal = failureOf(e, deps.log('files'))
    return refusal.code === 'not_ready' ? { ok: false, code: 'file_failed' } : refusal
  }
}

export function tooLarge(bytes: Uint8Array): Refusal | undefined {
  return bytes.byteLength > FILE_PUT_MAX_BYTES ? { ok: false, code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } } : undefined
}

export async function noteSaved(deps: InputDeps, conversationId: string, paths: string[]): Promise<void> {
  await say(
    deps,
    conversationId,
    paths.map((path) => ({ type: 'notice', code: 'file_saved', params: { path } })),
  )
}
