import { createHistory, createOutbox, resetHistory, subscribe } from '@scherff/client'
import type { ApiClient, Shown, State } from '@scherff/client'
import type { Session } from '../src/session'

export function chatDeps(state: State, api: ApiClient, toast: (text: Shown) => void = () => undefined): Pick<Session, 'history' | 'outbox' | 'watchOutbox'> {
  const watchers = new Set<() => void>()
  const history = createHistory()
  const outbox = createOutbox({
    state,
    api,
    toast,
    now: Date.now,
    changed: () => {
      for (const listener of [...watchers]) listener()
    },
  })
  let epoch = state.epoch
  subscribe(state, () => {
    if (state.epoch !== epoch) {
      epoch = state.epoch
      resetHistory(history)
    }
    outbox.reconcile()
  })
  return {
    history,
    outbox,
    watchOutbox: (listener) => {
      watchers.add(listener)
      return () => {
        watchers.delete(listener)
      }
    },
  }
}
