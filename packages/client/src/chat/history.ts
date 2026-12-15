import type { Message } from '@scherff/sdk/browser'
import { MESSAGES_DEFAULT_LIMIT } from '../api/limits'
import type { ApiClient } from '../api-client'
import { ApiFailure } from '../api-client'
import { hiddenInChat } from '../login-flow'
import { markReadAhead, mergeMessages } from '../state'
import type { State } from '../state'

export interface History {
  loaded: Set<string>
  exhausted: Set<string>
  fetching: Map<string, Promise<void>>
  marked: Map<string, string>
}

export interface HistoryEnv {
  state: State
  api: ApiClient
}

export function createHistory(): History {
  return { loaded: new Set<string>(), exhausted: new Set<string>(), fetching: new Map<string, Promise<void>>(), marked: new Map<string, string>() }
}

export function resetHistory(history: History): void {
  history.loaded.clear()
  history.exhausted.clear()
  history.marked.clear()
}

export function visibleMessages(state: State, conversationId: string): Message[] {
  return (state.messages.get(conversationId) ?? []).filter((message) => message.deletedAt === undefined && !hiddenInChat(state, message))
}

async function currentPage(env: HistoryEnv, id: string): Promise<Message[]> {
  for (;;) {
    const { epoch } = env.state
    const messages = await env.api.messages(id)
    if (epoch === env.state.epoch) return messages
  }
}

export function fetchNewest(history: History, env: HistoryEnv, id: string): Promise<void> {
  const running = history.fetching.get(id)
  if (running !== undefined) return running
  const job = (async () => {
    const messages = await currentPage(env, id)
    if (messages.length < MESSAGES_DEFAULT_LIMIT) history.exhausted.add(id)
    history.loaded.add(id)
    mergeMessages(env.state, id, messages)
  })().finally(() => {
    history.fetching.delete(id)
  })
  history.fetching.set(id, job)
  return job
}

export async function fetchOlder(history: History, env: HistoryEnv, id: string, before: string): Promise<Message[]> {
  const { epoch } = env.state
  const older = await env.api.messages(id, before)
  if (epoch !== env.state.epoch) return []
  if (older.length < MESSAGES_DEFAULT_LIMIT) history.exhausted.add(id)
  return older
}

export function unmarkedNewest(history: History, state: State, id: string): string | undefined {
  const newest = state.messages.get(id)?.at(-1)?.id
  if (newest === undefined || newest <= (state.readState.get(id)?.readUpTo ?? '') || history.marked.get(id) === newest) return undefined
  history.marked.set(id, newest)
  return newest
}

export async function sendReadMark(history: History, state: State, api: ApiClient, conversationId: string, messageId: string): Promise<void> {
  const undo = markReadAhead(state, conversationId, messageId)
  try {
    const result = await api.intent({ type: 'readMark', conversationId, messageId })
    if (result.ok) return
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
  }
  undo()
  if (history.marked.get(conversationId) === messageId) history.marked.delete(conversationId)
}
