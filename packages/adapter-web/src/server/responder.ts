import type { WebOptions } from '../options'
import type { Assets } from './assets'
import { securityHeaders } from './headers'

export interface Responder {
  respond: (body: BodyInit | null, status: number, extra?: Record<string, string>) => Response
  seal: (response: Response, extra?: Record<string, string>) => Response
  staticFile: (request: Request, rest: string) => Response
  page: (request: Request, html: string) => Response
}

const ONE_YEAR = 31536000

export function createResponder(options: WebOptions, assets: Assets): Responder {
  const headers = securityHeaders(options.publicOrigin)

  function respond(body: BodyInit | null, status: number, extra: Record<string, string> = {}): Response {
    return new Response(body, { status, headers: { ...headers, ...extra } })
  }

  return {
    respond,
    seal(response, extra = {}) {
      const sealed = new Response(response.body, response)
      for (const [name, value] of Object.entries({ ...headers, ...extra })) if (!sealed.headers.has(name)) sealed.headers.set(name, value)
      if (!sealed.headers.has('cache-control')) sealed.headers.set('cache-control', 'no-store')
      return sealed
    },
    page(request, html) {
      return respond(request.method === 'HEAD' ? null : html, 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
    },
    staticFile(request, rest) {
      const file = assets.files.get(rest === '' || rest.endsWith('/') ? `${rest}index.html` : rest)
      if (file === undefined) return respond('not found', 404)
      const cache = file.immutable ? `public, max-age=${String(ONE_YEAR)}, immutable` : 'no-cache'
      return respond(request.method === 'HEAD' ? null : new Blob([file.body as BlobPart]), 200, { 'content-type': file.type, 'cache-control': cache })
    },
  }
}
