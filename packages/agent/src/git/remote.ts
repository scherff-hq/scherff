import { WIP_PREFIX } from '@scherff/protocol'

export { normalizeRemote, sameRemote } from '@scherff/protocol'

export const SESSION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const WIP_SESSION_CHARS = 8

export function wipRef(sessionId: string): string {
  return `${WIP_PREFIX}${sessionId.slice(0, WIP_SESSION_CHARS)}`
}

export function validSessionId(sessionId: string): boolean {
  return SESSION_UUID.test(sessionId)
}

const REPO_PART = /^(?![-.])[A-Za-z0-9._-]+$/

const GITHUB_ADDRESS = /^(?:git@github\.com:|https:\/\/github\.com\/)([^/]+)\/([^/]+)$/

export function githubRepoName(address: string): string | undefined {
  const m = GITHUB_ADDRESS.exec(address)
  if (!m) return undefined
  const owner = m[1] ?? ''
  const name = (m[2] ?? '').replace(/\.git$/, '')
  return REPO_PART.test(owner) && REPO_PART.test(name) ? name : undefined
}
