import { useEffect } from 'react'
import { controlOf, controlUnread, folderOf, lastMessageOf, mutedIn, notificationsOn, subscribe, titleOf, totalUnread, ui, unreadOf } from '@scherff/client'
import type { State } from '@scherff/client'
import { data } from '@scherff/client'
import { useSession } from '../session'

const ALERT_BLINK_MS = 1000

const CONTROL_URGENT = 'control-urgent'

function newestOf(state: State, id: string): string {
  return lastMessageOf(state, id)?.id ?? ''
}

function seed(state: State, seen: Map<string, number>, newest: Map<string, string>): void {
  for (const id of state.readState.keys()) {
    seen.set(id, unreadOf(state, id))
    newest.set(id, newestOf(state, id))
  }
  seen.set(CONTROL_URGENT, controlUnread(state))
}

function raisedTitle(state: State, seen: Map<string, number>, newest: Map<string, string>, away: boolean): string | undefined {
  let title: string | undefined
  const control = controlOf(state)
  const urgent = controlUnread(state)
  if (control !== undefined && away && urgent > (seen.get(CONTROL_URGENT) ?? 0)) title = titleOf(control)
  seen.set(CONTROL_URGENT, urgent)
  for (const [id, entry] of state.readState) {
    const before = seen.get(id) ?? 0
    seen.set(id, entry.unread)
    const latest = newestOf(state, id)
    const fresh = latest > (newest.get(id) ?? '')
    newest.set(id, latest)
    const conversation = state.conversations.get(id)
    if (entry.unread > before && fresh && conversation !== undefined && conversation.kind !== 'control' && away && !mutedIn(state, folderOf(state, id)))
      title ??= titleOf(conversation)
  }
  return title
}

export function Alerts(): null {
  const { state, schedule, away } = useSession()
  useEffect(() => {
    let blinking: { text: string; tick: boolean; cancel: () => void } | undefined
    const seen = new Map<string, number>()
    const newest = new Map<string, string>()

    const paint = (): void => {
      const count = totalUnread(state)
      const current = state.current === undefined ? undefined : state.conversations.get(state.current)
      const base = ui('app.title')
      const named = current === undefined ? base : data(`${current.title} · ${base}`)
      document.title = blinking?.tick === true ? blinking.text : count > 0 ? `(${String(count)}) ${named}` : named
    }
    const stop = (): void => {
      blinking?.cancel()
      blinking = undefined
      paint()
    }
    const beat = (): void => {
      const active = blinking
      if (active === undefined) return
      active.tick = !active.tick
      active.cancel = schedule(beat, ALERT_BLINK_MS)
      paint()
    }
    const alert = (title: string): void => {
      if (blinking !== undefined) return
      blinking = { text: ui('alert.new_message', { title }), tick: true, cancel: () => undefined }
      blinking.cancel = schedule(beat, ALERT_BLINK_MS)
    }
    const check = (): void => {
      if (blinking !== undefined && !away()) stop()
      const title = raisedTitle(state, seen, newest, away())
      if (title !== undefined && notificationsOn(state)) alert(title)
      paint()
    }
    const returned = (): void => {
      if (!away()) stop()
    }

    seed(state, seen, newest)
    const unsubscribe = subscribe(state, check)
    document.addEventListener('visibilitychange', returned)
    window.addEventListener('focus', returned)
    paint()
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', returned)
      window.removeEventListener('focus', returned)
      blinking?.cancel()
      blinking = undefined
    }
  }, [state, schedule, away])
  return null
}
