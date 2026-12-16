import type { MemorySettings } from '@scherff/protocol'

export interface MemoryDraft {
  on: boolean
  thresholdTokens: string
  subagentThresholdTokens: string
  helloTimeoutMs: string
  source: 'hub' | 'git' | 'off'
  url: string
  rules: boolean
  jobs: boolean
  skills: boolean
}

export type MemoryField = 'thresholdTokens' | 'subagentThresholdTokens' | 'helloTimeoutMs' | 'url'

const WHOLE = /^\d+$/

export function draftOf(settings: MemorySettings): MemoryDraft {
  return {
    on: settings.rollover.on,
    thresholdTokens: String(settings.rollover.thresholdTokens),
    subagentThresholdTokens: String(settings.rollover.subagentThresholdTokens),
    helloTimeoutMs: String(settings.rollover.helloTimeoutMs),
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

export function settingsOf(draft: MemoryDraft): MemorySettings | { field: MemoryField } {
  const thresholdTokens = whole(draft.thresholdTokens)
  if (thresholdTokens === undefined) return { field: 'thresholdTokens' }
  const subagentThresholdTokens = whole(draft.subagentThresholdTokens)
  if (subagentThresholdTokens === undefined) return { field: 'subagentThresholdTokens' }
  const helloTimeoutMs = whole(draft.helloTimeoutMs)
  if (helloTimeoutMs === undefined) return { field: 'helloTimeoutMs' }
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
