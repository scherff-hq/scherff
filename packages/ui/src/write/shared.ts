import type { State } from '@scherff/client'
import type { SharedContent } from '../host'

type Receive = (content: SharedContent) => void

const targets = new WeakMap<State, { tag: string; receive: Receive }>()
const waiting = new WeakMap<State, { tag: string; content: SharedContent }>()

export function registerShareTarget(state: State, tag: string, receive: Receive): () => void {
  const target = { tag, receive }
  targets.set(state, target)
  const pending = waiting.get(state)
  waiting.delete(state)
  if (pending?.tag === tag) receive(pending.content)
  return () => {
    if (targets.get(state) === target) targets.delete(state)
  }
}

export function giveShare(state: State, tag: string, content: SharedContent): void {
  const target = targets.get(state)
  if (target?.tag === tag) target.receive(content)
  else waiting.set(state, { tag, content })
}
