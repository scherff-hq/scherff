import type { SessionInfo } from '@scherff/protocol'
import type { CoreContext } from './context'

export function reportCost(ctx: CoreContext, sessionId: string, describe: (s: SessionInfo) => SessionInfo): void {
  const s = ctx.deps.sessions().find((entry) => entry.sessionId === sessionId && entry.connected)
  if (s?.status !== 'idle' || ctx.deps.refreshCost?.(s.tag) !== true) return
  ctx.send({ type: 'sessionEvent', event: { kind: 'bridge', session: describe(s) } })
}
