import { TERM_INPUT_MAX } from '@scherff/protocol'
import type { AdapterContext, TerminalInput, Ulid } from '@scherff/sdk'
import { termInputRequestSchema, termOpenRequestSchema, termStreamRequestSchema } from '@scherff/client/schemas'
import { answer, badRequest, readJson } from './http'
import type { Route, RouteCall } from './routes'

export interface StreamOwners {
  ownerOf(streamId: string): string | undefined
  forget(streamId: string): void
}

export interface Terminal {
  owners: StreamOwners
  routes: Route[]
  closeFor(sessionId: string): void
}

const STALE = { ok: false, code: 'action_stale' } as const
const KEY_BYTES = 3
const encoder = new TextEncoder()

function inputBytes(input: TerminalInput): number {
  const run = input.run === undefined ? 0 : encoder.encode(input.run).length + 1
  const typed = input.typed === undefined ? 0 : encoder.encode(input.typed).length
  return run + typed + (input.keys?.length ?? 0) * KEY_BYTES
}

export function createTerminal(ctx: AdapterContext): Terminal {
  const owned = new Map<Ulid, string>()

  const owners: StreamOwners = {
    ownerOf: (streamId) => owned.get(streamId),
    forget: (streamId) => void owned.delete(streamId),
  }

  const mine = (call: RouteCall, streamId: Ulid): boolean => owned.get(streamId) === call.session.id

  function post(path: string, handle: Route['handle']): Route {
    return { method: 'POST', path: `api/term/${path}`, handle }
  }

  return {
    owners,
    closeFor(sessionId) {
      for (const [streamId, owner] of [...owned]) {
        if (owner !== sessionId) continue
        owned.delete(streamId)
        ctx.term.close(streamId).catch((error: unknown) => {
          ctx.log({ level: 'warn', message: 'terminal close failed', data: { error: String(error) } })
        })
      }
    },
    routes: [
      post('open', async (call) => {
        const body = await readJson(call.request, termOpenRequestSchema)
        if (body instanceof Response) return body
        const opened = await ctx.term.open(body.conversationId)
        if ('streamId' in opened) {
          owned.set(opened.streamId, call.session.id)
          return Response.json(opened)
        }
        return answer(opened)
      }),
      post('input', async (call) => {
        const body = await readJson(call.request, termInputRequestSchema)
        if (body instanceof Response) return body
        if (inputBytes(body.input) > TERM_INPUT_MAX) return badRequest()
        if (!mine(call, body.streamId)) return answer(STALE)
        const result = await ctx.term.input(body.streamId, body.input)
        if (!result.ok && result.code === 'action_stale') owned.delete(body.streamId)
        return answer(result)
      }),
      post('ping', async (call) => {
        const body = await readJson(call.request, termStreamRequestSchema)
        if (body instanceof Response) return body
        if (!mine(call, body.streamId)) return answer(STALE)
        const result = await ctx.term.input(body.streamId, { keys: [] })
        if (!result.ok && result.code === 'action_stale') owned.delete(body.streamId)
        return answer(result)
      }),
      post('close', async (call) => {
        const body = await readJson(call.request, termStreamRequestSchema)
        if (body instanceof Response) return body
        if (!mine(call, body.streamId)) return answer(STALE)
        owned.delete(body.streamId)
        await ctx.term.close(body.streamId)
        return answer({ ok: true })
      }),
    ],
  }
}
