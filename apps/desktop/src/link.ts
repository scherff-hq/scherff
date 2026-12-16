export interface PairTarget {
  origin: string
  code: string
}

const LINK_MAX = 2048
const PASTED = /^(https?:\/\/[^/?#@\s]+)((?:\/[^?#\s]*)?)\/pair#c=([A-Za-z0-9_-]{43})$/
const SEGMENT = /^[A-Za-z0-9._~-]+$/
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function safePath(path: string): boolean {
  return (
    path === '' ||
    path
      .slice(1)
      .split('/')
      .every((segment) => SEGMENT.test(segment) && segment !== '.' && segment !== '..')
  )
}

export function parsePairLink(text: string): PairTarget | undefined {
  const trimmed = text.trim()
  if (trimmed.length > LINK_MAX) return undefined
  const match = PASTED.exec(trimmed)
  if (match === null) return undefined
  const [, address = '', path = '', code = ''] = match
  if (!safePath(path)) return undefined
  const url = URL.parse(address)
  if (url === null) return undefined
  if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname)) return undefined
  return { origin: `${url.origin}${path}`, code }
}

const CODE = /^[A-Za-z0-9_-]{43}$/
const DEEP = /^scherff:\/\/pair\?([^#\s]*)$/

function addressOf(hub: string): string | undefined {
  const trimmed = hub.endsWith('/') ? hub.slice(0, -1) : hub
  const match = /^(https?:\/\/[^/?#@\s]+)((?:\/[^?#\s]*)?)$/.exec(trimmed)
  return match === null ? undefined : `${match[1] ?? ''}${match[2] ?? ''}`
}

export function parseDeepLink(text: string): PairTarget | undefined {
  const trimmed = text.trim()
  if (trimmed.length > LINK_MAX) return undefined
  const query = DEEP.exec(trimmed)?.[1]
  if (query === undefined) return undefined
  const params = new URLSearchParams(query)
  const keys = [...params.keys()]
  const hub = params.get('hub')
  const code = params.get('code')
  if (keys.length !== 2 || hub === null || code === null || !CODE.test(code)) return undefined
  const address = addressOf(hub)
  return address === undefined ? undefined : parsePairLink(`${address}/pair#c=${code}`)
}

export function parsePairInput(text: string): PairTarget | undefined {
  return parseDeepLink(text) ?? parsePairLink(text)
}

export function hubName(origin: string): string {
  return origin.slice(origin.indexOf('://') + 3)
}

export function socketBase(origin: string): string {
  return origin.replace(/^http/, 'ws')
}
