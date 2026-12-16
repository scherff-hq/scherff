export type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export function revocableFetch(inner: Fetcher, onRevoked: () => void): typeof fetch {
  const guarded: Fetcher = async (input, init) => {
    const response = await inner(input, init)
    if (response.status === 401) onRevoked()
    return response
  }
  return guarded as typeof fetch
}

export function withoutOrigin(inner: Fetcher): Fetcher {
  return (input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set('origin', '')
    return inner(input, { ...init, headers })
  }
}
