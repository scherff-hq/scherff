import { HUB_REPO_ROUTE } from './hub-repo'
import type { HubRepo } from './hub-repo'

const RECEIVE_PACK = 'git-receive-pack'
const HEADER_END = '\r\n\r\n'
const HEADER_END_BARE = '\n\n'
const DEFAULT_STATUS = 200

function refusesPush(request: Request, rest: string): boolean {
  const url = new URL(request.url)
  return url.searchParams.get('service') === RECEIVE_PACK || rest.endsWith(`/${RECEIVE_PACK}`)
}

function cgiEnv(request: Request, rest: string, machineId: string, repo: HubRepo): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    GIT_PROJECT_ROOT: repo.root,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: rest,
    REQUEST_METHOD: request.method,
    QUERY_STRING: new URL(request.url).search.replace(/^\?/, ''),
    CONTENT_TYPE: request.headers.get('content-type') ?? '',
    REMOTE_USER: machineId,
    REMOTE_ADDR: '127.0.0.1',
  }
  const encoding = request.headers.get('content-encoding')
  if (encoding !== null) env.HTTP_CONTENT_ENCODING = encoding
  const protocol = request.headers.get('git-protocol')
  if (protocol !== null) env.GIT_PROTOCOL = protocol
  for (const key of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'HOME']) {
    const value = process.env[key]
    if (value !== undefined) env[key] = value
  }
  return env
}

function splitCgi(out: Uint8Array): { head: string; body: Uint8Array } {
  const text = new TextDecoder('latin1').decode(out)
  const crlf = text.indexOf(HEADER_END)
  const lf = text.indexOf(HEADER_END_BARE)
  const useCrlf = crlf !== -1 && (lf === -1 || crlf <= lf)
  const at = useCrlf ? crlf : lf
  if (at === -1) return { head: '', body: out }
  const sep = useCrlf ? HEADER_END.length : HEADER_END_BARE.length
  return { head: text.slice(0, at), body: out.subarray(at + sep) }
}

function cgiResponse(out: Uint8Array): Response {
  const { head, body } = splitCgi(out)
  const headers = new Headers()
  let status = DEFAULT_STATUS
  for (const line of head.split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const name = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()
    if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10) || DEFAULT_STATUS
    else headers.append(name, value)
  }
  return new Response(body.slice(), { status, headers })
}

export async function serveMemoryGit(request: Request, rest: string, machineId: string, repo: HubRepo): Promise<Response> {
  if (!rest.startsWith(HUB_REPO_ROUTE) || !repo.exists()) return new Response('not found', { status: 404 })
  if (repo.readOnly && refusesPush(request, rest)) return new Response('read only', { status: 403 })
  const input = request.body === null ? new Uint8Array() : new Uint8Array(await request.arrayBuffer())
  const proc = Bun.spawn(['git', 'http-backend'], {
    env: cgiEnv(request, rest, machineId, repo),
    stdin: input,
    stdout: 'pipe',
    stderr: 'ignore',
  })
  const [out] = await Promise.all([new Response(proc.stdout).arrayBuffer(), proc.exited])
  return cgiResponse(new Uint8Array(out))
}
