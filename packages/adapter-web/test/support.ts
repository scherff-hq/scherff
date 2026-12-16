import { issueLoginLink } from '../src/server/auth/login-links'
import type { Rig } from '@scherff/sdk/testing'

export function listening(rigged: Rig): { hostname: string; port: number } {
  const entry = rigged.logged.find((e) => e.message === 'web adapter listening')
  const hostname = entry?.data?.hostname
  const port = entry?.data?.port
  if (typeof hostname !== 'string' || typeof port !== 'number') throw new Error('no listening log')
  return { hostname, port }
}

export async function signedIn(base: string, rigged: Rig, origin = 'http://127.0.0.1', basePath = '/'): Promise<string> {
  const token = new URL(issueLoginLink(rigged.dataDir, origin, basePath)).searchParams.get('t') ?? ''
  const response = await fetch(`${base}${basePath}login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin },
    body: new URLSearchParams({ t: token }).toString(),
  })
  return (response.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
}
