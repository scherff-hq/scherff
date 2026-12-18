import type { Action } from '@scherff/sdk/browser'
import type { WebKey } from '../i18n/keys'
import { translate } from '../i18n/ui'
import type { State } from '../state'

export interface Command {
  name: string
  description: string
}

interface Definition {
  name: string
  description: WebKey
  needsSubagents: boolean
  run: { kind: 'action'; action: (conversationId: string) => Action } | { kind: 'insert'; text: string }
}

const DEFINITIONS: Definition[] = [
  {
    name: '/ajanlar',
    description: 'cmd.subagents',
    needsSubagents: true,
    run: { kind: 'action', action: (conversationId) => ({ type: 'session.subagents', conversationId }) },
  },
  {
    name: '/agents',
    description: 'cmd.agents_alias',
    needsSubagents: true,
    run: { kind: 'action', action: (conversationId) => ({ type: 'session.subagents', conversationId }) },
  },
  {
    name: '/kapat',
    description: 'cmd.close',
    needsSubagents: false,
    run: { kind: 'action', action: (conversationId) => ({ type: 'session.close', conversationId, confirm: false }) },
  },
  { name: '/alarm', description: 'cmd.alarm', needsSubagents: false, run: { kind: 'insert', text: '/alarm ' } },
]

export function commandsFor(state: State, conversationId: string, query: string): Command[] {
  const entry = state.dashboard?.sessions.find((session) => session.conversationId === conversationId)
  const prefix = query.toLocaleLowerCase(state.locale)
  const offered = (item: Definition): boolean => {
    if (item.run.kind === 'insert') return true
    return entry !== undefined && entry.offline !== true && (!item.needsSubagents || entry.capabilities.subagents)
  }
  return DEFINITIONS.filter((item) => offered(item) && item.name.startsWith(prefix)).map((item) => ({
    name: item.name,
    description: translate(state.locale, item.description),
  }))
}

export function commandAction(name: string, conversationId: string): Action | undefined {
  const run = DEFINITIONS.find((item) => item.name === name)?.run
  return run?.kind === 'action' ? run.action(conversationId) : undefined
}

export function commandInsert(name: string): string | undefined {
  const run = DEFINITIONS.find((item) => item.name === name)?.run
  return run?.kind === 'insert' ? run.text : undefined
}
