const COOKIE_NAME = 'scherff_web'
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60

export interface CookieScope {
  publicOrigin: string
  basePath: string
}

function loopbackHttp(origin: string): boolean {
  const url = new URL(origin)
  return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
}

export function sessionCookie(value: string, scope: CookieScope, maxAge = SESSION_MAX_AGE_S): string {
  const secure = loopbackHttp(scope.publicOrigin) ? [] : ['Secure']
  return [`${COOKIE_NAME}=${value}`, 'HttpOnly', ...secure, 'SameSite=Strict', `Path=${scope.basePath}`, `Max-Age=${String(maxAge)}`].join('; ')
}

export function readCookie(request: Request): string | undefined {
  const header = request.headers.get('cookie')
  if (header === null) return undefined
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at > 0 && part.slice(0, at).trim() === COOKIE_NAME) return part.slice(at + 1).trim()
  }
  return undefined
}
