import type { AdapterContext } from '@scherff/sdk'
import { API_VERSION, bootSchema, messagesQuerySchema, pastSessionsQuerySchema } from '@scherff/client/schemas'
import type { WebOptions } from '../../options'
import type { ClientState } from './client-state'
import { fail, readQuery } from './http'
import { apiOfRequest, forApiAll } from './compat'
import type { Route } from './routes'

const SNAPSHOT_RETRIES = 3

export interface BootDeps {
  ctx: AdapterContext
  options: WebOptions
  state: ClientState
}

async function snapshot(deps: BootDeps) {
  for (let attempt = 0; ; attempt++) {
    const seq = await deps.ctx.lastSeq()
    const conversations = await deps.ctx.conversations()
    const [readState, dashboard, prefs, folders, notifications, lasts] = await Promise.all([
      deps.ctx.readState(),
      deps.ctx.dashboard(),
      deps.state.prefs(),
      deps.state.folders(),
      deps.state.notifications(),
      Promise.all(conversations.map((conversation) => deps.ctx.messages(conversation.id, { limit: 1 }))),
    ])
    const lastMessages = lasts.flat()
    if (attempt >= SNAPSHOT_RETRIES || (await deps.ctx.lastSeq()) === seq)
      return { seq, conversations, readState, dashboard, prefs, folders, notifications, lastMessages }
  }
}

export function bootRoute(deps: BootDeps): Route {
  return {
    method: 'GET',
    path: 'api/boot',
    async handle(call) {
      const { seq, conversations, readState, dashboard, prefs, folders, notifications, lastMessages } = await snapshot(deps)
      const user = prefs.locale === undefined ? {} : { locale: prefs.locale }
      const boot = bootSchema.parse({
        locale: deps.options.locale ?? deps.ctx.locale,
        user,
        conversations,
        readState,
        dashboard,
        prefs,
        folders: folders.folders,
        placements: folders.placements,
        notifications,
        lastMessages: forApiAll(apiOfRequest(call.request), lastMessages),
        seq,
        quotaWaitMs: deps.options.quotaWaitSeconds * 1000,
      })
      return Response.json({ ...boot, apiVersion: API_VERSION })
    },
  }
}

export function pastSessionsRoute(ctx: AdapterContext): Route {
  return {
    method: 'GET',
    path: 'api/past-sessions',
    async handle(call) {
      const query = readQuery(call.url, pastSessionsQuerySchema)
      if (query instanceof Response) return query
      return Response.json({ sessions: await ctx.pastSessions(query.machine, query.cwd, query.limit, query.provider) })
    },
  }
}

export function messagesRoute(ctx: AdapterContext): Route {
  return {
    method: 'GET',
    path: 'api/messages',
    async handle(call) {
      const query = readQuery(call.url, messagesQuerySchema)
      if (query instanceof Response) return query
      const known = (await ctx.conversations()).some((conversation) => conversation.id === query.conversation)
      if (!known) return fail(404, { code: 'action_stale' })
      const page = query.before === undefined ? { limit: query.limit } : { beforeId: query.before, limit: query.limit }
      return Response.json({ messages: forApiAll(apiOfRequest(call.request), await ctx.messages(query.conversation, page)) })
    },
  }
}
