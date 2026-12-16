import { alarmOpSchema, hookRequestSchema, jobOpSchema, syncApiRequestSchema, type SyncApiRequest } from '@scherff/protocol'
import { z } from 'zod'
import { HOOK_TOKEN_HEADER } from './endpoint'
import type { SessionTable } from '../sessions/session-table'
import type { LocalApiEvents } from './local-api'

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json()
  } catch {
    return undefined
  }
}

const empty = (): Response => Response.json({})

export async function handleHook(req: Request, table: SessionTable, events: LocalApiEvents, token: string): Promise<Response> {
  if (req.headers.get(HOOK_TOKEN_HEADER) !== token) return empty()
  const parsed = hookRequestSchema.safeParse(await readJson(req))
  if (!parsed.success || !table.applyHook(parsed.data)) return empty()
  try {
    return Response.json((await events.onHook(parsed.data)) ?? {})
  } catch {
    return empty()
  }
}

export async function handleTrust(req: Request, events: LocalApiEvents): Promise<Response> {
  const body = await readJson(req)
  const cwd = typeof body === 'object' && body !== null && 'cwd' in body ? body.cwd : undefined
  if (!events.onTrust || typeof cwd !== 'string' || !cwd) return empty()
  try {
    const trust = await events.onTrust(cwd, req.signal)
    return Response.json(trust === undefined ? {} : { trust })
  } catch {
    return empty()
  }
}

export async function handleSync(req: Request, events: LocalApiEvents): Promise<Response> {
  const parsed = syncApiRequestSchema.safeParse(await readJson(req))
  if (!parsed.success) return empty()
  const { cwd, choice, token, cancel } = parsed.data
  const request: SyncApiRequest = cancel === true ? { cwd, cancel } : choice === undefined ? { cwd } : { cwd, choice, token: token ?? '' }
  try {
    return Response.json(await events.onSync(request))
  } catch {
    return empty()
  }
}

const handoffRequestSchema = z.union([
  z.object({ tag: z.string().min(1), notePath: z.string().min(1) }).strict(),
  z.object({ tag: z.string().min(1), note: z.string() }).strict(),
])

export async function handleHandoff(req: Request, events: LocalApiEvents): Promise<Response> {
  const parsed = handoffRequestSchema.safeParse(await readJson(req))
  if (!parsed.success) return new Response('bad request', { status: 400 })
  const body = parsed.data
  const run = 'note' in body ? events.onHandoffNote?.(body.tag, body.note) : events.onHandoff?.(body.tag, body.notePath)
  if (run === undefined) return Response.json({ ok: false, error: 'not_implemented' })
  try {
    return Response.json(await run)
  } catch {
    return Response.json({ ok: false, error: 'internal' })
  }
}

const alarmRequestBodySchema = z.object({ tag: z.string().min(1), op: alarmOpSchema }).strict()

export async function handleAlarm(req: Request, events: LocalApiEvents): Promise<Response> {
  const parsed = alarmRequestBodySchema.safeParse(await readJson(req))
  if (!parsed.success) return new Response('bad request', { status: 400 })
  if (!events.onAlarm) return Response.json({ ok: false, error: { code: 'not_implemented' } })
  try {
    return Response.json(await events.onAlarm(parsed.data.tag, parsed.data.op))
  } catch {
    return Response.json({ ok: false, error: { code: 'internal' } })
  }
}

const jobRequestBodySchema = z.object({ tag: z.string().min(1), op: jobOpSchema }).strict()

export async function handleJob(req: Request, events: LocalApiEvents): Promise<Response> {
  const parsed = jobRequestBodySchema.safeParse(await readJson(req))
  if (!parsed.success) return new Response('bad request', { status: 400 })
  if (!events.onJob) return Response.json({ ok: false, error: { code: 'not_implemented' } })
  try {
    return Response.json(await events.onJob(parsed.data.tag, parsed.data.op))
  } catch {
    return Response.json({ ok: false, error: { code: 'internal' } })
  }
}

const sendFileRequestBodySchema = z.object({ tag: z.string().min(1), path: z.string().min(1), caption: z.string().optional() }).strict()

export async function handleSendFile(req: Request, events: LocalApiEvents): Promise<Response> {
  const parsed = sendFileRequestBodySchema.safeParse(await readJson(req))
  if (!parsed.success) return new Response('bad request', { status: 400 })
  if (!events.onSendFile) return Response.json({ ok: false, error: 'not_implemented' })
  try {
    return Response.json(await events.onSendFile(parsed.data.tag, parsed.data.path, parsed.data.caption))
  } catch {
    return Response.json({ ok: false, error: 'internal' })
  }
}
