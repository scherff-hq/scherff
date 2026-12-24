import type { ToolkitPluginSource } from '@scherff/protocol'
import type { ToolkitPluginDraft } from '@scherff/sdk'

const SHORTHAND = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const GITHUB_TREE = /^(\/[^/]+\/[^/]+)\/tree\/([^/]+)\/?$/

export type PluginPart = NonNullable<ToolkitPluginDraft['plugin']>['parts'][number]

export function sourceOf(address: string): ToolkitPluginSource | undefined {
  const text = address.trim()
  if (SHORTHAND.test(text)) return { url: `https://github.com/${text}` }
  if (!URL.canParse(text)) return undefined
  const url = new URL(text)
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.pathname === '/') return undefined
  const tree = url.hostname === 'github.com' ? GITHUB_TREE.exec(url.pathname) : null
  if (tree?.[1] !== undefined && tree[2] !== undefined) return { url: `https://github.com${tree[1]}`, ref: tree[2] }
  return { url: text.replace(/\/+$/, '') }
}

export const partKey = (part: Pick<PluginPart, 'kind' | 'name'>): string => `${part.kind} ${part.name}`

export const canTake = (part: PluginPart): boolean => part.state === 'new' || part.state === 'same' || part.state === 'update'

export function firstChoice(draft: ToolkitPluginDraft): { parts: string[]; servers: string[] } {
  const updating = draft.id !== undefined
  const parts = draft.files === 'ok' ? (draft.plugin?.parts ?? []).filter((part) => canTake(part) && (!updating || part.state !== 'new')) : []
  const servers = updating ? [] : (draft.plugin?.servers ?? []).filter((server) => server.state === 'new')
  return { parts: parts.map(partKey), servers: servers.map((server) => server.name) }
}
