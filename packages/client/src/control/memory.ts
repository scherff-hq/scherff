import type { MemorySettings } from '@scherff/protocol'

export interface MemoryDraft {
  on: boolean
  thresholdTokens: string
  subagentThresholdTokens: string
  helloSeconds: string
  source: 'hub' | 'git' | 'off'
  url: string
  rules: boolean
  jobs: boolean
  skills: boolean
}

export type MemoryField = 'thresholdTokens' | 'subagentThresholdTokens' | 'helloSeconds' | 'url'

const WHOLE = /^\d+$/
const SECONDS = /^\d+(\.\d{1,3})?$/
const SECOND = 1000

export function draftOf(settings: MemorySettings): MemoryDraft {
  return {
    on: settings.rollover.on,
    thresholdTokens: String(settings.rollover.thresholdTokens),
    subagentThresholdTokens: String(settings.rollover.subagentThresholdTokens),
    helloSeconds: String(settings.rollover.helloTimeoutMs / SECOND),
    source: settings.source.kind,
    url: settings.source.kind === 'git' ? settings.source.url : '',
    rules: settings.rules,
    jobs: settings.jobs,
    skills: settings.skills,
  }
}

function whole(text: string): number | undefined {
  const trimmed = text.trim()
  if (!WHOLE.test(trimmed)) return undefined
  const value = Number(trimmed)
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function milliseconds(text: string): number | undefined {
  const trimmed = text.trim()
  return SECONDS.test(trimmed) ? whole(String(Math.round(Number(trimmed) * SECOND))) : undefined
}

export function settingsOf(draft: MemoryDraft): MemorySettings | { field: MemoryField } {
  const thresholdTokens = whole(draft.thresholdTokens)
  if (thresholdTokens === undefined) return { field: 'thresholdTokens' }
  const subagentThresholdTokens = whole(draft.subagentThresholdTokens)
  if (subagentThresholdTokens === undefined) return { field: 'subagentThresholdTokens' }
  const helloTimeoutMs = milliseconds(draft.helloSeconds)
  if (helloTimeoutMs === undefined) return { field: 'helloSeconds' }
  const url = draft.url.trim()
  if (draft.source === 'git' && url === '') return { field: 'url' }
  return {
    rollover: { on: draft.on, thresholdTokens, subagentThresholdTokens, helloTimeoutMs },
    source: draft.source === 'git' ? { kind: 'git', url } : { kind: draft.source },
    rules: draft.rules,
    jobs: draft.jobs,
    skills: draft.skills,
  }
}
