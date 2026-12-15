import type { IntentResult } from '@scherff/sdk'
import type { z } from 'zod'
import type { ApiError } from '@scherff/client/schemas'

const JSON_BODY_LIMIT = 1024 * 1024

export function fail(status: number, body: ApiError): Response {
  return Response.json(body, { status })
}

export function badRequest(): Response {
  return fail(400, { code: 'bad_request' })
}

export function answer(result: IntentResult): Response {
  const stale = !result.ok && result.code === 'action_stale'
  return Response.json(result, { status: stale ? 404 : 200 })
}

export async function readJson<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S> | Response> {
  if (Number(request.headers.get('content-length') ?? '0') > JSON_BODY_LIMIT) return fail(413, { code: 'bad_request' })
  const text = await request.text()
  if (text.length > JSON_BODY_LIMIT) return fail(413, { code: 'bad_request' })
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return badRequest()
  }
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : badRequest()
}

export function readQuery<S extends z.ZodType>(url: URL, schema: S): z.output<S> | Response {
  const parsed = schema.safeParse(Object.fromEntries(url.searchParams))
  return parsed.success ? parsed.data : badRequest()
}
