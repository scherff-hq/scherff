import { providerLabelOf } from '@scherff/sdk'
import type { Conversation, DashboardState, Locale } from '@scherff/sdk'
import { ui } from '../i18n/ui'
import { characters } from '../render/html'

const TITLE_LIMIT = 124
const SLEEP_MARK = '💤 '
const SEPARATOR = ' · '

function clip(text: string): string {
  const all = characters(text)
  if (all.length <= TITLE_LIMIT) return text
  return `${all.slice(0, TITLE_LIMIT - 1).join('')}…`
}

function basename(path: string): string {
  const parts = path.split('/').filter((part) => part.length > 0)
  return parts.at(-1) ?? path
}

function folderLabel(conversation: Conversation, dashboard: DashboardState): string | undefined {
  if (conversation.cwd === undefined) return undefined
  const machine = dashboard.machines.find((entry) => entry.id === conversation.machineId)
  const favorite = machine?.favorites.find((entry) => entry.path === conversation.cwd)
  return favorite?.label ?? basename(conversation.cwd)
}

function machineName(conversation: Conversation, dashboard: DashboardState): string | undefined {
  if (dashboard.machines.length < 2) return undefined
  return dashboard.machines.find((entry) => entry.id === conversation.machineId)?.name
}

const DEFAULT_PROVIDER = 'claude'

function providerLabel(conversation: Conversation, dashboard: DashboardState): string | undefined {
  const provider = conversation.provider
  if (provider === undefined || provider === DEFAULT_PROVIDER) return undefined
  const machine = dashboard.machines.find((entry) => entry.id === conversation.machineId)
  return providerLabelOf(machine, provider)
}

function awake(conversation: Conversation, dashboard: DashboardState): boolean {
  return dashboard.sessions.some((entry) => entry.conversationId === conversation.id)
}

export function topicTitle(conversation: Conversation, dashboard: DashboardState, locale: Locale): string {
  if (conversation.kind === 'control') return ui(locale, 'topic.control_title')
  if (conversation.kind !== 'session') return clip(conversation.title)
  const parts = [providerLabel(conversation, dashboard), conversation.title, folderLabel(conversation, dashboard), machineName(conversation, dashboard)].filter(
    (part) => part !== undefined,
  )
  return clip(`${awake(conversation, dashboard) ? '' : SLEEP_MARK}${parts.join(SEPARATOR)}`)
}
