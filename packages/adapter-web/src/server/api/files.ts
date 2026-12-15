import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import { sniffImage, ULID_PATTERN, ulidSchema } from '@scherff/sdk'
import type { AdapterContext } from '@scherff/sdk'
import { CAPTION_MAX } from '@scherff/client/schemas'
import { answer, badRequest, fail } from './http'
import type { Route } from './routes'

const FILE_PREFIX = 'api/files/'

function encodeName(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function uploadRoute(ctx: AdapterContext): Route {
  return {
    method: 'POST',
    path: 'api/files',
    async handle(call) {
      let form: FormData
      try {
        form = await call.request.formData()
      } catch {
        return badRequest()
      }
      const conversation = ulidSchema.safeParse(form.get('conversation'))
      const file = form.get('file')
      if (!conversation.success || !(file instanceof File)) return badRequest()
      if (file.size > FILE_PUT_MAX_BYTES) return fail(413, { code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } })
      const caption = form.get('caption')
      const clipped = typeof caption === 'string' ? caption.slice(0, CAPTION_MAX) : ''
      const result = await ctx.send({
        type: 'uploadFile',
        conversationId: conversation.data,
        name: file.name === '' ? 'file' : file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
        ...(clipped === '' ? {} : { caption: clipped }),
        image: form.get('image') === 'true',
      })
      return answer(result)
    },
  }
}

export function downloadRoute(ctx: AdapterContext): Route {
  return {
    method: 'GET',
    prefix: FILE_PREFIX,
    async handle(call) {
      const id = call.rest.slice(FILE_PREFIX.length)
      if (!ULID_PATTERN.test(id)) return fail(404, { code: 'bad_request' })
      const content = await ctx.files.read(id)
      if (content === undefined) return fail(404, { code: 'action_stale' })
      const image = sniffImage(content.bytes)
      const disposition = `${image === undefined ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeName(content.name)}`
      return new Response(new Blob([content.bytes as BlobPart]), {
        headers: {
          'content-type': image === undefined ? 'application/octet-stream' : `image/${image}`,
          'content-disposition': disposition,
          'content-security-policy': "default-src 'none'; sandbox",
          'x-content-type-options': 'nosniff',
          'cache-control': 'private, no-store',
        },
      })
    },
  }
}
