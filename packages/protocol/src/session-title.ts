import { basename } from 'node:path'
import type { MachineFavorite, SessionInfo } from './session'

export const DEFAULT_TITLE_MAX = 100

export const TITLE_SOURCES = ['name', 'transcript', 'prompt', 'folder'] as const

export type TitleSource = (typeof TITLE_SOURCES)[number]

export interface SessionLead {
  title: string
  source: TitleSource
}

function fit(title: string, max: number): string {
  const chars = Array.from(title)
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : title
}

function leadOf(s: SessionInfo, favorites: MachineFavorite[]): SessionLead {
  if (s.name !== undefined) return { title: s.name, source: 'name' }
  if (s.transcriptTitle !== undefined) return { title: s.transcriptTitle, source: 'transcript' }
  if (s.conversationTitle !== undefined) return { title: s.conversationTitle, source: 'prompt' }
  const dirLabel = favorites.find((f) => f.path === s.cwd)?.label ?? basename(s.cwd)
  return { title: `${dirLabel} · ${s.branch ?? ''}`, source: 'folder' }
}

export function sessionLead(s: SessionInfo, favorites: MachineFavorite[], maxLength: number = DEFAULT_TITLE_MAX): SessionLead {
  const lead = leadOf(s, favorites)
  return { title: fit(lead.title, maxLength), source: lead.source }
}

export function nextTitle(title: string, taken: string[]): string {
  const m = /^(.*?)\s+(\d+)$/.exec(title)
  const base = m?.[1] ?? title
  let n = m?.[2] === undefined ? 2 : Number(m[2]) + 1
  while (taken.includes(`${base} ${String(n)}`)) n++
  return `${base} ${String(n)}`
}
