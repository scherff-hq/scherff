import { TOOLKIT_NAME_MAX, TOOLKIT_NAMES_MAX, TOOLKIT_URL_MAX } from '@scherff/protocol/limits'
import { TOOLKIT_HEADER_NAME, TOOLKIT_NAME, toolkitIdFor } from '@scherff/protocol/toolkit-names'
import type { ToolkitEntry, ToolkitRemote } from '@scherff/protocol'

export interface ToolkitDraft {
  id: string | undefined
  name: string
  url: string
  headers: string
}

export type ToolkitField = 'name' | 'url' | 'headers'

export function draftOf(entry?: ToolkitRemote): ToolkitDraft {
  return entry === undefined
    ? { id: undefined, name: '', url: '', headers: '' }
    : { id: entry.id, name: entry.name, url: entry.upstreamUrl, headers: entry.headerNames.join(', ') }
}

export function entryOf(draft: ToolkitDraft, taken: ReadonlySet<string>): ToolkitEntry | { field: ToolkitField } {
  const name = draft.name.trim()
  if (name.length > TOOLKIT_NAME_MAX || !TOOLKIT_NAME.test(name)) return { field: 'name' }
  const headerNames = draft.headers
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
  if (headerNames.length > TOOLKIT_NAMES_MAX || !headerNames.every((part) => part.length <= TOOLKIT_NAME_MAX && TOOLKIT_HEADER_NAME.test(part))) {
    return { field: 'headers' }
  }
  const upstreamUrl = draft.url.trim()
  if (upstreamUrl.length > TOOLKIT_URL_MAX || !URL.canParse(upstreamUrl) || !/^https?:$/.test(new URL(upstreamUrl).protocol)) return { field: 'url' }
  return {
    id: draft.id ?? toolkitIdFor(name, taken),
    name,
    kind: 'remote',
    upstreamUrl,
    auth: headerNames.length === 0 ? 'none' : 'header',
    headerNames,
  }
}
