import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import type { AdapterContext } from '@scherff/sdk'
import type { Locale } from '@scherff/sdk/browser'
import type { WebOptions } from '../options'
import type { Assets } from './assets'
import type { Auth } from './auth'
import { sessionCookie } from './auth/cookies'
import { jsonError } from './auth/guard'
import type { GuardPass } from './auth/guard'
import type { Peer } from './auth/routes'
import type { Api } from './api/routes'
import type { SocketData } from './api/socket'
import type { Ota } from './ota'
import { renderPage } from './pair-page'
import { createResponder } from './responder'
import { upgradeSocket } from './api/upgrade'

export interface RunningServer {
  hostname: string
  port: number
  adminPort: number | undefined
  stop(): void
}

const OTA_ADMIN = 'ota/admin/'
const BODY_SLACK = 1024 * 1024
const ADMIN_IDLE_SECONDS = 255
const PAGES = new Set(['', 'index.html'])

type Handler = (request: Request, peer: Peer, bound: Bun.Server<SocketData>) => Promise<Response | undefined>

function serve(options: WebOptions, api: Api, handle: Handler): Bun.Server<SocketData> {
  return Bun.serve<SocketData>({
    port: options.port,
    hostname: options.hostname,
    maxRequestBodySize: FILE_PUT_MAX_BYTES + BODY_SLACK,
    fetch: (request, bound) => handle(request, bound, bound),
    websocket: {
      perMessageDeflate: true,
      open: (socket) => {
        api.hub.attach(socket)
      },
      close: (socket) => {
        api.hub.detach(socket)
      },
      message: () => undefined,
    },
  })
}

function serveAdmin(options: WebOptions, ota: Ota): Bun.Server<undefined> {
  return Bun.serve({
    port: options.otaAdminPort,
    hostname: options.otaAdminHostname,
    maxRequestBodySize: options.otaMaxUploadBytes + BODY_SLACK,
    idleTimeout: ADMIN_IDLE_SECONDS,
    fetch: async (request) => {
      const { pathname } = new URL(request.url)
      const rest = pathname.startsWith(options.basePath) ? pathname.slice(options.basePath.length) : ''
      if (!rest.startsWith(OTA_ADMIN)) return new Response('not found', { status: 404 })
      return (await ota.handle(request, rest)) ?? new Response('not found', { status: 404 })
    },
  })
}

function startAdmin(options: WebOptions, ota: Ota, log: AdapterContext['log']): Bun.Server<undefined> | undefined {
  if (!ota.enabled) return undefined
  try {
    return serveAdmin(options, ota)
  } catch (error) {
    log({ level: 'error', message: 'update admin is unavailable', data: { error: String(error), port: options.otaAdminPort } })
    return undefined
  }
}

function stopAll(...servers: Bun.Server<unknown>[]): void {
  for (const server of servers) void server.stop(true)
}

async function signOut(auth: Auth, api: Api, onlyThis: boolean, passed: GuardPass): Promise<void> {
  if (!onlyThis) {
    await auth.sessions.revokeAll()
    auth.dropPairCodes()
    await auth.devices.revokeAll()
    return
  }
  if (passed.kind === 'device') await auth.devices.revoke(passed.session.id.slice('device:'.length))
  else await auth.sessions.revoke(passed.session)
  api.hub.closeSession(passed.session.id)
}

export function startServer(options: WebOptions, assets: Assets, auth: Auth, api: Api, locale: Locale, ota: Ota, log: AdapterContext['log']): RunningServer {
  const { respond, seal, staticFile, page } = createResponder(options, assets)
  const values = { appId: options.appId, locale, basePath: options.basePath }
  const pairPage = renderPage(assets, values, 'pair.html')
  const indexPage = renderPage(assets, values, 'index.html')

  async function authenticated(request: Request, rest: string, bound: Bun.Server<SocketData>): Promise<Response | undefined> {
    const passed = await auth.guard(request)
    const isPage = request.method !== 'POST' && PAGES.has(rest)
    if (passed instanceof Response) {
      if (isPage && passed.status === 401) return respond(null, 303, { location: `${options.basePath}login`, 'cache-control': 'no-store' })
      return seal(passed)
    }
    const extra = passed.renewed === undefined ? {} : { 'set-cookie': passed.renewed }
    if (request.method === 'POST' && (rest === 'logout' || rest === 'api/logout-all')) {
      await signOut(auth, api, rest === 'logout', passed)
      return seal(Response.json({}), passed.kind === 'device' ? {} : { 'set-cookie': sessionCookie('', options, 0) })
    }
    if (rest === 'ws') {
      const refused = upgradeSocket(request, passed, bound)
      return refused === undefined ? undefined : seal(refused)
    }
    if (rest.startsWith('api/')) return seal(await api.handle(request, rest, passed), extra)
    if (isPage) return seal(page(request, indexPage), extra)
    return seal(jsonError(404, 'not_found'), extra)
  }

  async function open(request: Request, peer: Peer, rest: string): Promise<Response | undefined> {
    const reading = request.method === 'GET' || request.method === 'HEAD'
    if (rest === 'login') {
      if (reading) return seal(auth.login.page(request))
      if (request.method === 'POST') return seal(await auth.login.submit(request, peer))
    }
    if (rest === 'pair' && request.method === 'POST') return seal(await auth.pair.submit(request, peer))
    if (reading && (rest === 'pair' || rest === 'pair.html')) return page(request, pairPage)
    return undefined
  }

  async function handle(request: Request, peer: Peer, bound: Bun.Server<SocketData>): Promise<Response | undefined> {
    const { pathname } = new URL(request.url)
    const rest = pathname.slice(options.basePath.length)
    if (!pathname.startsWith(options.basePath) || rest.startsWith(OTA_ADMIN)) return respond('not found', 404)
    const answered = (await ota.handle(request, rest)) ?? (await open(request, peer, rest))
    if (answered !== undefined) return answered
    const guarded = rest === 'logout' || rest === 'ws' || rest.startsWith('api/')
    if (guarded) return authenticated(request, rest, bound)
    if (request.method !== 'GET' && request.method !== 'HEAD') return respond('method not allowed', 405, { allow: 'GET, HEAD' })
    if (PAGES.has(rest)) return authenticated(request, rest, bound)
    return staticFile(request, rest)
  }

  const server = serve(options, api, handle)
  const adminServer = startAdmin(options, ota, log)
  return {
    adminPort: adminServer === undefined ? undefined : (adminServer.port ?? options.otaAdminPort),
    hostname: server.hostname ?? options.hostname,
    port: server.port ?? options.port,
    stop: () => {
      stopAll(...(adminServer === undefined ? [server] : [server, adminServer]))
    },
  }
}
