import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import { playableMedia, sniffImage, ULID_PATTERN, ulidSchema } from '@scherff/sdk'
import type { AdapterContext } from '@scherff/sdk'
import { CAPTION_MAX } from '@scherff/client/schemas'
import { answer, badRequest, fail } from './http'
import type { Route } from './routes'

const FILE_PREFIX = 'api/files/'

function span(range: string, size: number): { start: number; end: number } | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (match === null || (match[1] === '' && match[2] === '')) return undefined
  const first = match[1] === '' ? Math.max(0, size - Number(match[2])) : Number(match[1])
  const last = match[1] === '' || match[2] === '' ? size - 1 : Number(match[2])
  if (first < 0 || first >= size || last < first) return undefined
  return { start: first, end: Math.min(last, size - 1) }
}

function ranged(bytes: Uint8Array, range: string | null, headers: Record<string, string>): Response {
  if (range === null) return new Response(new Blob([bytes as BlobPart]), { headers })
  const found = span(range, bytes.length)
  if (found === undefined) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${String(bytes.length)}` } })
  const part = bytes.subarray(found.start, found.end + 1)
  return new Response(new Blob([part as BlobPart]), {
    status: 206,
    headers: { ...headers, 'content-range': `bytes ${String(found.start)}-${String(found.end)}/${String(bytes.length)}` },
  })
}

function encodeName(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

async function formOf(request: Request): Promise<FormData | undefined> {
  try {
    return await request.formData()
  } catch {
    return undefined
  }
}

function fileIn(form: FormData): File | Response {
  const file = form.get('file')
  if (!(file instanceof File)) return badRequest()
  return file.size > FILE_PUT_MAX_BYTES ? fail(413, { code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } }) : file
}

const nameOf = (file: File): string => (file.name === '' ? 'file' : file.name)

export function stageRoute(ctx: AdapterContext): Route {
  return {
    method: 'POST',
    path: 'api/files/stage',
    async handle(call) {
      const form = await formOf(call.request)
      if (form === undefined) return badRequest()
      const file = fileIn(form)
      if (file instanceof Response) return file
      return Response.json({ file: await ctx.files.put(new Uint8Array(await file.arrayBuffer()), nameOf(file)) })
    },
  }
}

export function uploadRoute(ctx: AdapterContext): Route {
  return {
    method: 'POST',
    path: 'api/files',
    async handle(call) {
      const form = await formOf(call.request)
      if (form === undefined) return badRequest()
      const conversation = ulidSchema.safeParse(form.get('conversation'))
      if (!conversation.success) return badRequest()
      const file = fileIn(form)
      if (file instanceof Response) return file
      const caption = form.get('caption')
      const clipped = typeof caption === 'string' ? caption.slice(0, CAPTION_MAX) : ''
      const result = await ctx.send({
        type: 'uploadFile',
        conversationId: conversation.data,
        name: nameOf(file),
        bytes: new Uint8Array(await file.arrayBuffer()),
        ...(clipped === '' ? {} : { caption: clipped }),
        image: form.get('image') === 'true',
      })
      return answer(result)
    },
  }
}

const POSTER_SUFFIX = '/poster'

async function posterResponse(ctx: AdapterContext, id: string): Promise<Response> {
  if (!ULID_PATTERN.test(id)) return fail(404, { code: 'bad_request' })
  const bytes = await ctx.files.poster(id)
  if (bytes === undefined) return fail(404, { code: 'action_stale' })
  return new Response(new Blob([bytes as BlobPart]), {
    headers: {
      'content-type': 'image/jpeg',
      'content-disposition': 'inline',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
    },
  })
}

export function downloadRoute(ctx: AdapterContext): Route {
  return {
    method: 'GET',
    prefix: FILE_PREFIX,
    async handle(call) {
      const id = call.rest.slice(FILE_PREFIX.length)
      const slash = id.indexOf('/')
      if (slash !== -1) return id.slice(slash) === POSTER_SUFFIX ? posterResponse(ctx, id.slice(0, slash)) : fail(404, { code: 'bad_request' })
      if (!ULID_PATTERN.test(id)) return fail(404, { code: 'bad_request' })
      const content = await ctx.files.read(id)
      if (content === undefined) return fail(404, { code: 'action_stale' })
      const image = sniffImage(content.bytes)
      const media = image === undefined && playableMedia(content.mime) !== undefined ? content.mime : undefined
      const inline = image !== undefined || media !== undefined
      const headers: Record<string, string> = {
        'content-type': image === undefined ? (media ?? 'application/octet-stream') : `image/${image}`,
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeName(content.name)}`,
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
      }
      if (media === undefined) return new Response(new Blob([content.bytes as BlobPart]), { headers })
      return ranged(content.bytes, call.request.headers.get('range'), { ...headers, 'accept-ranges': 'bytes' })
    },
  }
}
