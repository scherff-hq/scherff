import type { AdapterContext } from '@scherff/sdk'
import type { WebOptions } from '../../options'
import type { DeviceStore } from '../auth/devices'
import type { GuardPass } from '../auth/guard'
import type { WebSession, WebSessions } from '../auth/sessions'
import { createClientKeys } from './client-keys'
import { bootRoute, messagesRoute, pastSessionsRoute } from './conversations'
import { createClientState } from './client-state'
import type { ClientState } from './client-state'
import { devicesRoutes } from './devices'
import { downloadRoute, stageRoute, uploadRoute } from './files'
import { fail } from './http'
import { intentRoute } from './intents'
import { prefsRoutes } from './prefs'
import { pushRoutes } from './push'
import { voiceRoutes } from './voice'
import { createSocketHub } from './socket'
import type { SocketHub } from './socket'
import { createTerminal } from './terminal'
import type { Terminal } from './terminal'
import { createPush } from '../push'
import type { PushTokens } from '../push/tokens'

export interface RouteCall {
  request: Request
  url: URL
  rest: string
  session: WebSession
  kind: GuardPass['kind']
}

export interface Route {
  method: 'GET' | 'POST'
  path?: string
  prefix?: string
  handle(call: RouteCall): Promise<Response>
}

export interface ApiDeps {
  ctx: AdapterContext
  options: WebOptions
  sessions: WebSessions
  devices: DeviceStore
  state?: ClientState
  recheckMs?: number
  beatMs?: number
  fcmFetch?: typeof fetch
  voiceFetch?: typeof fetch
}

export interface Api {
  hub: SocketHub
  start(): void
  stop(): void
  handle(request: Request, rest: string, pass: GuardPass): Promise<Response>
}

const SOCKET_RECHECK_MS = 30_000
const DAY_MS = 86_400_000

function matches(route: Route, method: string, rest: string): boolean {
  if (route.method !== method) return false
  if (route.path !== undefined) return route.path === rest
  return route.prefix !== undefined && rest.startsWith(route.prefix)
}

function watchRevocations(sessions: WebSessions, devices: DeviceStore, hub: SocketHub, tokens: PushTokens): (() => void)[] {
  return [
    sessions.onRevoked(() => {
      hub.closeAll()
    }),
    devices.onChange((change) => {
      if (change.type === 'revoked') {
        if (change.id === undefined) hub.closeAll()
        else hub.closeSession(`device:${change.id}`)
        void (change.id === undefined ? tokens.clear() : tokens.unregister(change.id))
      }
      void devices.list().then((list) => {
        hub.push({ kind: 'devices', devices: list })
      })
    }),
  ]
}

function buildHub(deps: ApiDeps, terminal: Terminal): SocketHub {
  return createSocketHub({
    ctx: deps.ctx,
    streams: terminal.owners,
    recheckMs: deps.recheckMs ?? SOCKET_RECHECK_MS,
    idleMs: deps.options.presenceIdleSeconds * 1000,
    ...(deps.beatMs === undefined ? {} : { beatMs: deps.beatMs }),
    onIdle: (sessionId) => {
      terminal.closeFor(sessionId)
    },
  })
}

export function createApi(deps: ApiDeps): Api {
  const { ctx, options, sessions, devices } = deps
  const terminal = createTerminal(ctx)
  const hub = buildHub(deps, terminal)
  const push = createPush({ ctx, options, hub, devices, ...(deps.fcmFetch === undefined ? {} : { fetch: deps.fcmFetch }) })
  const state =
    deps.state ??
    createClientState(
      ctx,
      (frame) => {
        hub.push(frame)
      },
      options.notificationRetentionDays * DAY_MS,
      (notification) => {
        push.notified(notification)
      },
    )
  const routes: Route[] = [
    bootRoute({ ctx, options, state }),
    messagesRoute(ctx),
    intentRoute(ctx, state, createClientKeys()),
    uploadRoute(ctx),
    stageRoute(ctx),
    downloadRoute(ctx),
    pastSessionsRoute(ctx),
    ...prefsRoutes(state),
    ...devicesRoutes({ options, devices, dataDir: ctx.dataDir }),
    ...pushRoutes({ tokens: push.tokens, hub }),
    ...voiceRoutes({ kv: ctx.kv, ...(deps.voiceFetch === undefined ? {} : { fetch: deps.voiceFetch }) }),
    ...terminal.routes,
  ]
  const releases: (() => void)[] = []

  return {
    hub,
    start() {
      hub.start()
      state.start()
      push.start(state)
      releases.push(...watchRevocations(sessions, devices, hub, push.tokens))
    },
    stop() {
      for (const release of releases.splice(0)) release()
      push.stop()
      state.stop()
      hub.stop()
    },
    async handle(request, rest, pass) {
      const route = routes.find((candidate) => matches(candidate, request.method, rest))
      if (route === undefined) return fail(404, { code: 'bad_request' })
      try {
        return await route.handle({ request, url: new URL(request.url), rest, session: pass.session, kind: pass.kind })
      } catch (error) {
        ctx.log({ level: 'error', message: 'api route failed', data: { path: rest, error: String(error) } })
        return Response.json({ code: 'internal' }, { status: 500 })
      }
    },
  }
}
