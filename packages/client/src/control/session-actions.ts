import type { Action } from '@scherff/sdk/browser'
import type { DashboardState } from '../api/schemas'
import { data } from '../dom'
import type { Shown } from '../dom'
import { notice } from '../format'
import { ApiFailure } from '../api-client'
import type { ApiClient } from '../api-client'
import { ui } from '../i18n/ui'
import type { State } from '../state'

export interface ActionEnv {
  state: State
  api: ApiClient
  toast: (text: Shown) => void
}

export type Entry = DashboardState['sessions'][number]
export type Label = Entry['actions'][number]['label']

export function labelText(state: State, label: Label): Shown {
  return 'code' in label ? notice(state.locale, label.code, label.params) : data(label.text)
}

export interface Failure {
  text: Shown
  code: string | undefined
}

type Sent = { failure: Failure } | { conversationId: string | undefined }

async function send(env: ActionEnv, action: Action, folderId: string | undefined): Promise<Sent> {
  try {
    const result = await env.api.intent({ type: 'perform', action, ...(folderId === undefined ? {} : { folderId }) })
    return result.ok
      ? { conversationId: result.conversationId }
      : { failure: { text: notice(env.state.locale, result.code, result.params), code: result.code } }
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    return { failure: { text: ui('chat.action_failed'), code: undefined } }
  }
}

export async function attempt(env: ActionEnv, action: Action, folderId?: string): Promise<Failure | undefined> {
  const sent = await send(env, action, folderId)
  return 'failure' in sent ? sent.failure : undefined
}

export async function performFor(env: ActionEnv, action: Action, folderId?: string): Promise<{ conversationId: string | undefined } | undefined> {
  const sent = await send(env, action, folderId)
  if (!('failure' in sent)) return sent
  env.toast(sent.failure.text)
  return undefined
}

export async function perform(env: ActionEnv, action: Action, folderId?: string): Promise<boolean> {
  const failure = await attempt(env, action, folderId)
  if (failure === undefined) return true
  env.toast(failure.text)
  return false
}

export interface SessionChoice {
  kind: string
  label: Shown
  run: () => Promise<unknown>
}

export function choicesOf(env: ActionEnv, entry: Entry): SessionChoice[] {
  const id = entry.conversationId
  const caps = entry.capabilities
  const act =
    (action: Action): (() => Promise<unknown>) =>
    () =>
      perform(env, action)
  const out: SessionChoice[] = entry.actions.map((item) => ({
    kind: 'action',
    label: labelText(env.state, item.label),
    run: act(item.action),
  }))
  if (caps.compact) out.push({ kind: 'compact', label: ui('head.compact'), run: act({ type: 'session.compact', conversationId: id }) })
  if (caps.subagents) out.push({ kind: 'subagents', label: ui('head.subagents'), run: act({ type: 'session.subagents', conversationId: id }) })
  if (entry.autoAccept !== undefined) {
    const on = !entry.autoAccept
    out.push({
      kind: 'autoAccept',
      label: ui(on ? 'head.auto_accept_on' : 'head.auto_accept_off'),
      run: act({ type: 'session.autoAccept', conversationId: id, on }),
    })
  }
  const targets = caps.handoff ? (env.state.dashboard?.machines ?? []).filter((machine) => machine.online && machine.id !== entry.machineId) : []
  for (const machine of targets) {
    out.push({
      kind: `handoff:${machine.id}`,
      label: ui('head.handoff', { machine: machine.name }),
      run: act({ type: 'session.handoff', conversationId: id, target: machine.id }),
    })
  }
  return out
}
