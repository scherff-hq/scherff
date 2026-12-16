import type { MemorySettings } from '@scherff/protocol'
import type { RolloverConfig } from '../core/rollover-text'

export function effectiveRollover(settings: MemorySettings | null, local: RolloverConfig | undefined): RolloverConfig | undefined {
  if (settings === null) return local
  const { rollover } = settings
  if (!rollover.on) return undefined
  return {
    thresholdTokens: rollover.thresholdTokens,
    subagentThresholdTokens: rollover.subagentThresholdTokens,
    helloTimeoutMs: rollover.helloTimeoutMs,
  }
}
