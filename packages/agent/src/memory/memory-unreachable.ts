import type { MemoryUnreachable } from '@scherff/protocol'
import { MEMORY_UNREACHABLE_TEXT_MAX } from '@scherff/protocol'
import type { GitResult } from '../git/run-git'

export type UnreachableCause = Omit<MemoryUnreachable, 'user'>

export const NO_GIT_MESSAGE = 'git gave no message'

const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*@/gi
const TOKENS = /\b(?:gh[pousr]_|github_pat_|glpat-|xox[abp]-)[A-Za-z0-9_-]+/g

const KINDS: readonly [RegExp, UnreachableCause['kind']][] = [
  [/permission denied \(publickey/i, 'no_ssh_key'],
  [/host key verification failed/i, 'host_key'],
  [/could not resolve (host|hostname)|name or service not known|nodename nor servname/i, 'no_host'],
  [/authentication failed|could not read (username|password)|terminal prompts disabled|invalid username or password|error: 40[13]/i, 'auth_failed'],
  [/repository not found|does not appear to be a git repository|repository '.*' not found/i, 'not_found'],
]

export function scrub(text: string): string {
  return text.replace(URL_CREDENTIALS, '$1').replace(TOKENS, '***')
}

export function classifyGitFailure(result: GitResult): UnreachableCause {
  if (result.timedOutAfterMs !== undefined) return { kind: 'timeout' }
  const match = KINDS.find(([pattern]) => pattern.test(result.out))
  if (match !== undefined) return { kind: match[1] }
  const last = result.out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .pop()
  const detail = scrub(last ?? '').slice(0, MEMORY_UNREACHABLE_TEXT_MAX)
  return { kind: 'other', detail: detail === '' ? NO_GIT_MESSAGE : detail }
}
