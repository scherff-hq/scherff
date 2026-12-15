import type { ProviderConfig } from '../config/agent-config'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import type { AcpEntry, AcpStore } from './store'

export interface RestoreTarget {
  store: AcpStore
  configOf(provider: string): ProviderConfig | undefined
  reopen(config: ProviderConfig, tag: string, entry: AcpEntry): Promise<void>
  ended(tag: string, entry: AcpEntry, detail: string): void
}

function reasonOf(e: unknown): string {
  return e instanceof AgentFailure ? (e.detail ?? e.code) : errorText(e)
}

export async function restoreLive(target: RestoreTarget): Promise<void> {
  target.store.prune()
  await Promise.all(
    target.store.liveEntries().map(async ([tag, entry]) => {
      const config = target.configOf(entry.provider)
      if (config?.resume !== true) {
        target.ended(tag, entry, 'the provider cannot resume sessions')
        return
      }
      try {
        await target.reopen(config, tag, entry)
      } catch (e) {
        target.ended(tag, entry, reasonOf(e))
      }
    }),
  )
}
