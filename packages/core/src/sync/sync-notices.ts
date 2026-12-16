import { RpcError, wipRefSchema } from '@scherff/protocol'
import { maskSecrets } from '../util/log'
import type { HandoffReceipt, Notice } from '@scherff/protocol'

type CheckoutReceipt = NonNullable<HandoffReceipt['git']>

export const SYNC_REPLY_CODES = [
  'sync_pulled',
  'sync_pulled_detached',
  'sync_changes',
  'sync_untracked',
  'sync_unreachable',
  'sync_failed',
  'sync_timeout',
  'sync_backed_up',
  'sync_busy',
  'sync_unresolved',
] as const

export type SyncReplyCode = (typeof SYNC_REPLY_CODES)[number]

export interface SyncNotice extends Notice {
  code: SyncReplyCode
}

export type SyncChoice = 'local' | 'remote'

export type SyncOutcome =
  { kind: 'none' } | { kind: 'pulled'; notices: SyncNotice[] } | { kind: 'choice'; machine: string } | { kind: 'kept'; notices: SyncNotice[] }

export const NONE: SyncOutcome = { kind: 'none' }

export const INVALID_REPLY = 'invalid reply'

const SHORT_SHA = 7

function checkoutNotice(machine: string, receipt: CheckoutReceipt): SyncNotice {
  const sha = receipt.sha.slice(0, SHORT_SHA)
  if (receipt.branch !== undefined && !receipt.detached) return { code: 'sync_pulled', params: { machine, branch: receipt.branch, sha } }
  return { code: 'sync_pulled_detached', params: { machine, sha } }
}

export function pulledNotices(
  machine: string,
  receipt: CheckoutReceipt,
  changes: number,
  ref: string,
  untracked: number,
  backup: string | undefined,
): SyncNotice[] {
  return [
    checkoutNotice(machine, receipt),
    ...(changes === 0 ? [] : [{ code: 'sync_changes', params: { count: changes, ref } } satisfies SyncNotice]),
    ...(untracked > 0 ? [{ code: 'sync_untracked', params: { count: untracked } } satisfies SyncNotice] : []),
    ...(backup === undefined ? [] : [{ code: 'sync_backed_up', params: { ref: backup } } satisfies SyncNotice]),
  ]
}

export function firstLine(text: string): string {
  return maskSecrets((text.split('\n')[0] ?? '').trim())
}

export function reasonOf(e: unknown): string {
  if (e instanceof RpcError && e.error !== undefined) return firstLine(e.error.detail ?? e.error.code)
  return firstLine(e instanceof Error ? e.message : String(e))
}

export function backupOf(e: unknown): string | undefined {
  if (!(e instanceof RpcError)) return undefined
  const ref = e.error?.params?.backup
  return typeof ref === 'string' && wipRefSchema.safeParse(ref).success ? ref : undefined
}

export function failedNotices(machine: string, e: unknown): SyncNotice[] {
  const backup = backupOf(e)
  const reason = e instanceof InvalidReply ? INVALID_REPLY : reasonOf(e)
  return [
    { code: 'sync_failed', params: { machine, reason } },
    ...(backup === undefined ? [] : [{ code: 'sync_backed_up', params: { ref: backup } } satisfies SyncNotice]),
  ]
}

export class InvalidReply extends Error {
  constructor() {
    super(INVALID_REPLY)
  }
}

export class Cancelled extends Error {}
