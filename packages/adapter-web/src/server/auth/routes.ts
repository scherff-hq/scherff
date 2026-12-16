import type { Locale } from '@scherff/sdk/browser'
import type { WebOptions } from '../../options'
import { sessionCookie } from './cookies'
import { jsonError, mediaType, originMatches } from './guard'
import type { LoginLinks } from './login-links'
import { loginPage } from './pages'
import { verifyPassword } from './password'
import type { RateLimit } from './rate-limit'
import type { WebSessions } from './sessions'

export interface Peer {
  requestIP(request: Request): { address: string } | null
}

export interface LoginRoutes {
  page(request: Request): Response
  submit(request: Request, peer: Peer): Promise<Response>
}

export interface LoginDeps {
  options: WebOptions
  locale: Locale
  dataDir: string
  sessions: WebSessions
  links: LoginLinks
  limit: RateLimit
}

const BODY_LIMIT = 4096
const PAGE_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin' }

export function clientIp(request: Request, peer: Peer, trustProxy: boolean): string {
  if (trustProxy) {
    const hops = (request.headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((hop) => hop.trim())
      .filter((hop) => hop !== '')
    const last = hops[hops.length - 1]
    if (last !== undefined) return last
  }
  return peer.requestIP(request)?.address ?? 'unknown'
}

export function createLoginRoutes(deps: LoginDeps): LoginRoutes {
  const { options, locale } = deps
  const html = (status: number, body: string): Response => new Response(body, { status, headers: PAGE_HEADERS })

  async function credentials(request: Request): Promise<URLSearchParams | Response> {
    if (mediaType(request) !== 'application/x-www-form-urlencoded') return jsonError(415, 'unsupported_media_type')
    if (Number(request.headers.get('content-length') ?? '0') > BODY_LIMIT) return jsonError(413, 'too_large')
    const text = await request.text()
    return text.length > BODY_LIMIT ? jsonError(413, 'too_large') : new URLSearchParams(text)
  }

  async function accepted(form: URLSearchParams): Promise<boolean> {
    const token = form.get('t')
    if (token !== null) return deps.links.redeem(token)
    return verifyPassword(deps.dataDir, form.get('password') ?? '')
  }

  return {
    page(request) {
      const token = new URL(request.url).searchParams.get('t') ?? undefined
      return html(200, loginPage(locale, token === undefined ? { basePath: options.basePath } : { basePath: options.basePath, token }))
    },
    async submit(request, peer) {
      if (!originMatches(request, options.publicOrigin)) return jsonError(403, 'forbidden')
      const ip = clientIp(request, peer, options.trustProxy)
      const release = deps.limit.attempt(ip)
      if (release === undefined) return html(429, loginPage(locale, { basePath: options.basePath, message: 'login.blocked' }))
      const form = await credentials(request)
      if (form instanceof Response) return form
      if (!(await accepted(form))) return html(401, loginPage(locale, { basePath: options.basePath, message: 'login.failed' }))
      release()
      const cookie = await deps.sessions.create()
      return new Response(null, {
        status: 303,
        headers: { location: options.basePath, 'set-cookie': sessionCookie(cookie, options), 'cache-control': 'no-store' },
      })
    },
  }
}
