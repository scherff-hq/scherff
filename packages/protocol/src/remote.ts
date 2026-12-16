import { isAbsolute, resolve } from 'node:path'

export function normalizeRemote(url: string): string {
  let u = url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
  if (/^file:\/\//i.test(u)) return resolve(u.slice('file://'.length))
  const scheme = /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?(\/.*)?$/i.exec(u)
  if (scheme) return `${(scheme[2] ?? '').toLowerCase()}${scheme[3] ?? ''}`
  const scp = /^(?:[^@/]+@)?([^/:]+):(.+)$/.exec(u)
  if (scp && !isAbsolute(u)) return `${(scp[1] ?? '').toLowerCase()}/${(scp[2] ?? '').replace(/^\/+/, '')}`
  if (isAbsolute(u)) u = resolve(u)
  return u
}

export function sameRemote(a: string, b: string): boolean {
  return normalizeRemote(a) === normalizeRemote(b)
}
