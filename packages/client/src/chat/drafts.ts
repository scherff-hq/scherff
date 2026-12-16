import { setDraft } from '../state'
import type { State } from '../state'

export const DRAFT_PREFIX = 'scherff.draft.'

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

export function loadDrafts(state: State, storage: DraftStorage | undefined): void {
  if (storage === undefined) return
  for (let at = 0; at < storage.length; at += 1) {
    const key = storage.key(at)
    const text = key?.startsWith(DRAFT_PREFIX) === true ? storage.getItem(key) : null
    if (key !== null && text !== null && text.trim() !== '') state.drafts.set(key.slice(DRAFT_PREFIX.length), text)
  }
}

export function saveDraft(state: State, storage: DraftStorage | undefined, conversationId: string, text: string): void {
  setDraft(state, conversationId, text)
  try {
    if (text.trim() === '') storage?.removeItem(DRAFT_PREFIX + conversationId)
    else storage?.setItem(DRAFT_PREFIX + conversationId, text)
  } catch {
    return
  }
}

export function draftOf(state: State, conversationId: string): string {
  return state.drafts.get(conversationId) ?? ''
}
