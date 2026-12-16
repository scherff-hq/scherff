import { join } from 'node:path'
import type { Links } from '../links/links'
import type { Store } from '../store/store'
import type { Clock } from '../util/clock'
import { TranscriptStore } from './transcript-store'
import type { TranscriptStoreOptions } from './transcript-store'
import { TranscriptSync } from './transcript-sync'
import type { Flushed } from './transcript-sync'

export interface TranscriptsOptions {
  home: string
  store: Store
  links: Links
  clock: Clock
  retentionDays?: number | null
  limits?: Pick<TranscriptStoreOptions, 'maxSessionBytes' | 'maxMachineBytes'>
  log: (scope: string) => (e: unknown) => void
}

export interface Transcripts {
  store: TranscriptStore
  flushTranscript(machineId: string, sessionId: string): Promise<Flushed>
  attach(): () => void
}

export function createTranscripts(options: TranscriptsOptions): Transcripts {
  const { retentionDays, limits } = options
  const store = new TranscriptStore(join(options.home, 'transcripts'), {
    clock: options.clock,
    ...(retentionDays === undefined ? {} : { retentionDays }),
    ...limits,
  })
  const sync = new TranscriptSync({ links: options.links, store, clock: options.clock, log: options.log })
  const failure = options.log('transcripts')
  options.store.onSweep(() => {
    try {
      if (store.sweep() > 0) sync.clearFull()
    } catch (e) {
      failure(e)
    }
    return Promise.resolve()
  })
  return { store, flushTranscript: (machineId, sessionId) => sync.flush(machineId, sessionId), attach: () => sync.attach() }
}
