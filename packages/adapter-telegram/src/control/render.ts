import { MIRROR_LEVELS, formatContext, formatUsage } from '@scherff/sdk'
import type { Action, DashboardState, Locale, MirrorLevel, Mode } from '@scherff/sdk'
import { labelText } from '@scherff/sdk'
import { ui } from '../i18n/ui'
import type { TelegramKey } from '../i18n/keys'
import { LIMIT } from '../render/chunks'
import { escapeHtml } from '../render/html'
import { modeButton } from '../render/mode'

export interface DashButton {
  text: string
  data?: string
  action?: Action
}

export interface DashboardView {
  html: string
  rows: DashButton[][]
}

const PING_PREFIX = 'p:'
const WIZARD_NEW = 'w:new'
const WIZARD_RESUME = 'w:res'
const WIZARD_REPO = 'w:repo'
const PANEL_LOGIN = 'a:login'
const PANEL_REVOKE = 'a:revoke'

type Session = DashboardState['sessions'][number]
type Machine = DashboardState['machines'][number]
type Account = Machine['accounts'][string][number]

const ICONS: Record<string, string> = { idle: '🟢', busy: '⏳', awaiting_permission: '🔐', awaiting_answer: '❓' }
const UNKNOWN_ICON = '⚪'

const MODE_KEYS: Record<Mode, TelegramKey> = { desk: 'dashboard.mode_desk', away: 'dashboard.mode_away' }
const MIRROR_KEYS: Record<MirrorLevel, TelegramKey> = {
  text: 'dashboard.mirror_text',
  summary: 'dashboard.mirror_summary',
  full: 'dashboard.mirror_full',
}
const MIRROR_BUTTONS: Record<MirrorLevel, TelegramKey> = {
  text: 'button.mirror_text',
  summary: 'button.mirror_summary',
  full: 'button.mirror_full',
}

function icon(session: Session): string {
  return ICONS[session.status] ?? UNKNOWN_ICON
}

function sessionLine(session: Session, locale: Locale): string | undefined {
  const details = [
    session.context === undefined ? undefined : formatContext(session.context.used, session.context.limit, locale),
    session.account === undefined ? undefined : ui(locale, 'dashboard.session_account', { label: escapeHtml(session.account) }),
  ].filter((detail) => detail !== undefined)
  if (details.length === 0) return undefined
  return `${icon(session)} ${escapeHtml(session.title)}\n${details.join(' · ')}`
}

function accountState(account: Account, locale: Locale, now: number): string {
  if (account.loggedOut === true) return ui(locale, 'dashboard.logged_out')
  if (account.loggedIn === true && account.usage === undefined) return ui(locale, 'dashboard.logged_in')
  return formatUsage(account.usage, { locale, now })
}

function providerLabel(machine: Machine, provider: string): string {
  return machine.providers.find((entry) => entry.id === provider)?.label ?? provider
}

function machineLines(machine: Machine, showName: boolean, locale: Locale, now: number): string[] {
  const lines: string[] = []
  if (showName) {
    const state = ui(locale, machine.online ? 'dashboard.online' : 'dashboard.offline')
    lines.push(ui(locale, 'dashboard.machine', { name: escapeHtml(machine.name), state }))
  }
  if (!machine.online) return lines
  const providers = Object.entries(machine.accounts)
  if (providers.every(([, accounts]) => accounts.length === 0)) return lines
  lines.push(ui(locale, 'dashboard.accounts'))
  for (const [provider, accounts] of providers) {
    const name = providers.length > 1 ? `${providerLabel(machine, provider)} · ` : ''
    for (const account of accounts) {
      const label = `${name}${account.label}`
      lines.push(ui(locale, 'dashboard.account_line', { label: escapeHtml(label), usage: escapeHtml(accountState(account, locale, now)) }))
    }
  }
  return lines
}

function bodyLines(state: DashboardState, locale: Locale, now: number): string[] {
  const status = ui(locale, 'dashboard.status', { mode: ui(locale, MODE_KEYS[state.mode]), mirror: ui(locale, MIRROR_KEYS[state.mirror]) })
  const lines = [ui(locale, 'topic.control_title'), status]
  const details = state.sessions.map((session) => sessionLine(session, locale)).filter((line) => line !== undefined)
  if (state.sessions.length === 0) lines.push(ui(locale, 'dashboard.empty'))
  lines.push(...details)
  const showNames = state.machines.length > 1 || state.machines.some((machine) => !machine.online)
  for (const machine of state.machines) lines.push(...machineLines(machine, showNames, locale, now))
  return lines
}

function fitLines(lines: string[]): string {
  const kept: string[] = []
  let length = 0
  for (const line of lines) {
    const next = length + line.length + (kept.length === 0 ? 0 : 1)
    if (next > LIMIT) break
    kept.push(line)
    length = next
  }
  return kept.join('\n')
}

function sessionRows(state: DashboardState, locale: Locale): DashButton[][] {
  return state.sessions.map((session) => [
    { text: `${icon(session)} ${session.title}`, data: `${PING_PREFIX}${session.conversationId}` },
    ...session.actions.map((entry) => ({ text: labelText(locale, entry.label), action: entry.action })),
  ])
}

function startRows(state: DashboardState, locale: Locale): DashButton[][] {
  const rows: DashButton[][] = [
    [
      { text: ui(locale, 'button.new_session'), data: WIZARD_NEW },
      { text: ui(locale, 'button.resume_session'), data: WIZARD_RESUME },
    ],
  ]
  if (state.machines.some((machine) => machine.online)) rows.push([{ text: ui(locale, 'button.add_repo'), data: WIZARD_REPO }])
  return rows
}

function capable(machine: Machine, provider: string, key: 'login' | 'accounts'): boolean {
  return machine.providers.some((entry) => entry.id === provider && entry.capabilities[key])
}

function loginRows(machine: Machine, locale: Locale): DashButton[][] {
  return Object.entries(machine.accounts).flatMap(([provider, accounts]) =>
    accounts
      .filter((account) => account.loggedOut === true && capable(machine, provider, 'login'))
      .map((account): DashButton[] => {
        const name = providerLabel(machine, provider)
        const action: Action = { type: 'provider.login', machineId: machine.id, provider, ...(account.isDefault ? {} : { accountId: account.id }) }
        return [{ text: ui(locale, 'button.provider_login_account', { provider: name }), action }]
      }),
  )
}

function machineAccountRows(machine: Machine, several: boolean, locale: Locale): DashButton[][] {
  const providers = Object.entries(machine.accounts)
  const rows: DashButton[][] = []
  for (const [provider, accounts] of providers) {
    for (const account of accounts) {
      if (!account.removable) continue
      const label = several ? `${account.label} · ${machine.name}` : account.label
      const action: Action = { type: 'account.remove', machineId: machine.id, provider, accountId: account.id, confirm: false }
      rows.push([{ text: ui(locale, 'button.remove_account', { label }), action }])
    }
  }
  rows.push(...loginRows(machine, locale))
  for (const [provider] of providers) {
    if (!capable(machine, provider, 'accounts')) continue
    const where = [several ? machine.name : undefined, providers.length > 1 ? providerLabel(machine, provider) : undefined]
      .filter((part) => part !== undefined)
      .join(' · ')
    const text = where === '' ? ui(locale, 'button.add_account') : ui(locale, 'button.add_account_on', { where })
    const action: Action = capable(machine, provider, 'login')
      ? { type: 'provider.login', machineId: machine.id, provider, add: true }
      : { type: 'account.loginStart', machineId: machine.id, provider }
    rows.push([{ text, action }])
  }
  return rows
}

function accountRows(state: DashboardState, locale: Locale): DashButton[][] {
  const several = state.machines.length > 1
  return state.machines.filter((machine) => machine.online).flatMap((machine) => machineAccountRows(machine, several, locale))
}

function pluginRows(state: DashboardState, locale: Locale): DashButton[][] {
  const rows = new Map<string, DashButton[]>()
  for (const entry of state.plugins) {
    const row = rows.get(entry.plugin) ?? []
    row.push({ text: labelText(locale, entry.label), action: entry.action })
    rows.set(entry.plugin, row)
  }
  return [...rows.values()]
}

function panelRows(locale: Locale): DashButton[][] {
  return [[{ text: ui(locale, 'button.panel_login'), data: PANEL_LOGIN }], [{ text: ui(locale, 'button.panel_revoke'), data: PANEL_REVOKE }]]
}

function settingsRows(state: DashboardState, locale: Locale): DashButton[][] {
  const next = MIRROR_LEVELS[(MIRROR_LEVELS.indexOf(state.mirror) + 1) % MIRROR_LEVELS.length] ?? 'text'
  const rows: DashButton[][] = [[modeButton(locale, state.mode), { text: ui(locale, MIRROR_BUTTONS[next]), data: `l:${next}` }]]
  if (state.sync !== undefined) {
    rows.push([{ text: ui(locale, state.sync ? 'button.sync_on' : 'button.sync_off'), data: `y:${state.sync ? 'off' : 'on'}` }])
  }
  return rows
}

export function renderDashboard(state: DashboardState, locale: Locale, now: number, webLogin = false): DashboardView {
  return {
    html: fitLines(bodyLines(state, locale, now)),
    rows: [
      ...sessionRows(state, locale),
      ...startRows(state, locale),
      ...accountRows(state, locale),
      ...pluginRows(state, locale),
      ...(webLogin ? panelRows(locale) : []),
      ...settingsRows(state, locale),
    ],
  }
}
