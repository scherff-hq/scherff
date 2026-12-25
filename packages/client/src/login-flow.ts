import type { Action, ActionButton, Message, NoticeCode, NoticeParams } from '@scherff/sdk/browser'
import type { LoginFlow, State } from './state'
import { setLogin } from './state'

export interface PendingLink {
  message: Message
  url: string
  userCode: string | undefined
  cancel: ActionButton | undefined
}

interface Link {
  url: string
}

function linkOf(message: Message, provider: string): Link | undefined {
  for (const block of message.blocks) {
    if (block.type !== 'notice' || block.code !== 'login_link') continue
    const url = block.params?.url
    if (typeof url === 'string' && block.params?.provider === provider) return { url }
  }
  return undefined
}

function userCodeOf(message: Message): string | undefined {
  for (const block of message.blocks) {
    if (block.type === 'notice' && block.code === 'enter_code' && typeof block.params?.code === 'string') return block.params.code
  }
  return undefined
}

function cancelOf(message: Message): ActionButton | undefined {
  return message.actions.flat().find((button) => button.action.type === 'account.loginCancel')
}

function controlMessages(state: State): Message[] {
  const control = [...state.conversations.values()].find((conversation) => conversation.kind === 'control')
  return control === undefined ? [] : (state.messages.get(control.id) ?? [])
}

export function pendingLink(state: State): PendingLink | undefined {
  const { login } = state
  if (login === undefined) return undefined
  const list = controlMessages(state)
  for (const message of [...list].reverse()) {
    const link = linkOf(message, login.provider)
    if (link === undefined) continue
    const cancel = cancelOf(message)
    if (login.kind === 'account' && cancel === undefined) return undefined
    return { message, url: link.url, userCode: userCodeOf(message), cancel }
  }
  return undefined
}

export interface LoginOutcome {
  ok: boolean
  code: NoticeCode
  params: NoticeParams | undefined
}

const ACCOUNT_OUTCOMES: Partial<Record<NoticeCode, boolean>> = { account_saved: true, account_duplicate: true, login_cancelled: true, login_failed: false }
const PROVIDER_OUTCOMES: Partial<Record<NoticeCode, boolean>> = {
  provider_login_ok: true,
  account_saved: true,
  account_duplicate: true,
  provider_login_failed: false,
  provider_login_failed_reason: false,
  provider_login_link_too_long: false,
}

function outcomeOf(message: Message, table: Partial<Record<NoticeCode, boolean>>): LoginOutcome | undefined {
  for (const block of message.blocks) {
    if (block.type !== 'notice') continue
    const ok = table[block.code]
    if (ok !== undefined) return { ok, code: block.code, params: block.params }
  }
  return undefined
}

export function loginOutcome(state: State, flow: LoginFlow, cardId: string): LoginOutcome | undefined {
  const list = controlMessages(state)
  const at = list.findIndex((message) => message.id === cardId)
  if (at < 0) return undefined
  if (flow.kind === 'provider') {
    const card = list[at]
    return card === undefined ? undefined : outcomeOf(card, PROVIDER_OUTCOMES)
  }
  for (const message of list.slice(at + 1)) {
    const outcome = outcomeOf(message, ACCOUNT_OUTCOMES)
    if (outcome !== undefined) return outcome
  }
  return undefined
}

export function hiddenInChat(state: State, message: Message): boolean {
  return state.loginCards.has(message.id) || pendingLink(state)?.message.id === message.id
}

export function safeHref(url: string): string | undefined {
  return /^https?:\/\//i.test(url) ? url : undefined
}

export function openLoginFor(state: State, action: Action): void {
  if (action.type !== 'provider.login' && action.type !== 'account.loginStart') return
  const machine = state.dashboard?.machines.find((m) => m.id === action.machineId)
  const label = machine?.providers.find((p) => p.id === action.provider)?.label ?? action.provider
  const extra =
    action.type === 'provider.login'
      ? { ...(action.add === true ? { add: true as const } : {}), ...(action.accountId === undefined ? {} : { accountId: action.accountId }) }
      : {}
  setLogin(state, { machineId: action.machineId, provider: action.provider, label, kind: action.type === 'provider.login' ? 'provider' : 'account', ...extra })
}
