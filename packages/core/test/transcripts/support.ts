import { mkdtempSync, rmSync } from 'node:fs'
import type { SessionInfo } from '@scherff/protocol'
import { createTranscripts } from '../../src/index'
import type { Transcripts, TranscriptsOptions } from '../../src/index'
import { flowRig } from '../flow/support'
import type { FlowRig } from '../flow/support'
import { snap } from '../support/sessions'
import type { StoreEnv } from '../support/stores'

export const SID = '0f8fad5b-d9cb-469f-a165-70867728950e'
export const SID2 = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

export const jl = (lines: string[]): string => lines.map((l) => `${l}\n`).join('')

export const entry = (n: number, pad = 0): string => JSON.stringify({ type: 'assistant', n, text: 'x'.repeat(pad) })

export const tmpRoot = (cleanups: (() => void)[]): string => {
  const dir = mkdtempSync('/tmp/sh-')
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

export interface TranscriptRig extends FlowRig {
  transcripts: Transcripts
  dir: string
  offsets(machineId: string): { sessionId: string; offset: number }[][]
  append(machineId: string, sessionId: string, offset: number, lines: string[], reset?: boolean): void
  copy(machineId: string, sessionId?: string): string
}

export async function transcriptRig(env: StoreEnv, cleanups: (() => void)[], options: Partial<TranscriptsOptions> = {}): Promise<TranscriptRig> {
  const r = await flowRig(env)
  const dir = tmpRoot(cleanups)
  const transcripts = createTranscripts({ home: dir, store: r.store, links: r.links, clock: env.clock, log: () => (e) => r.logged.push(e), ...options })
  cleanups.push(transcripts.attach())
  return {
    ...r,
    transcripts,
    dir,
    offsets: (machineId) =>
      (r.agents[machineId]?.received ?? [])
        .filter(
          (m): m is { type: 'transcriptOffsets'; offsets: { sessionId: string; offset: number }[] } => (m as { type: string }).type === 'transcriptOffsets',
        )
        .map((m) => m.offsets),
    append: (machineId, sessionId, offset, lines, reset) => {
      r.agents[machineId]?.send({ type: 'transcriptAppend', sessionId, offset, lines, ...(reset === undefined ? {} : { reset }) })
    },
    copy: (machineId, sessionId = SID) => transcripts.store.read(machineId, sessionId) ?? '',
  }
}

export const session = (tag: string, sessionId: string, over: Partial<SessionInfo> = {}): SessionInfo => snap(tag, { sessionId, ...over })
