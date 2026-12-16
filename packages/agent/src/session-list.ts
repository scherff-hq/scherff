import type { SessionListing } from './local/local-api'
import { localEndpoint } from './local/endpoint'
import { currentLocale, t } from './i18n/t'
import type { MessageKey } from './i18n/en'
import type { Exec } from './util/exec'

export const FIELD = '|'

export const PANE_FORMAT = `#{pane_id}${FIELD}#{session_name}${FIELD}#{session_attached}`

interface Row {
  tmux: string
  title: string
  status: string
  place: string
  attached: string
  id: string
}

export interface ListingTable {
  lines: string[]
  names: string[]
}

const STATUS_KEYS: Record<string, MessageKey> = {
  idle: 'status.idle',
  busy: 'status.busy',
  awaiting_permission: 'status.awaiting_permission',
  awaiting_answer: 'status.awaiting_answer',
  ended: 'status.ended',
}

function statusText(status: string): string {
  const key = STATUS_KEYS[status]
  return key === undefined ? status : t(key)
}

function place(cwd: string, home: string): string {
  return cwd.startsWith(home) ? `~${cwd.slice(home.length)}` : cwd
}

function parsePane(line: string): { pane: string; name: string; attached: string } | undefined {
  const parts = line.split(FIELD)
  const pane = parts.length > 2 ? parts[0] : undefined
  const name = parts.length > 2 ? parts.slice(1, -1).join(FIELD) : undefined
  const attached = parts[parts.length - 1] ?? ''
  return pane && name ? { pane, name, attached } : undefined
}

function rowOf(name: string, attached: string, session: SessionListing | undefined, home: string): Row {
  return {
    tmux: name,
    title: session?.title ?? t('sessionList.notConnected'),
    status: session ? statusText(session.status) : '-',
    place: session ? place(session.cwd, home) : '-',
    attached: attached === '0' ? t('sessionList.background') : t('sessionList.attached'),
    id: session?.sessionId?.slice(0, 8) ?? '-',
  }
}

const widthOf = (text: string): number => Array.from(text).length

const pad = (text: string, width: number): string => text + ' '.repeat(width - widthOf(text))

export function listingTable(panes: string, sessions: SessionListing[], home: string, prefix: string): ListingTable {
  const byPane = new Map<string, SessionListing>()
  for (const s of sessions) if (s.connected && s.pane !== undefined) byPane.set(s.pane, s)
  const rows: Row[] = []
  const seen = new Set<string>()
  for (const line of panes.split('\n')) {
    const parsed = parsePane(line)
    if (!parsed?.name.startsWith(prefix) || seen.has(parsed.name)) continue
    seen.add(parsed.name)
    rows.push(rowOf(parsed.name, parsed.attached, byPane.get(parsed.pane), home))
  }
  const head: Row = {
    tmux: t('sessionList.headTmux'),
    title: t('sessionList.headTitle'),
    status: t('sessionList.headStatus'),
    place: t('sessionList.headFolder'),
    attached: t('sessionList.headScreen'),
    id: t('sessionList.headConversation'),
  }
  const sorted = rows.sort((a, b) => a.title.localeCompare(b.title, currentLocale()))
  const all = [head, ...sorted]
  const keys = Object.keys(head) as (keyof Row)[]
  const width = Object.fromEntries(keys.map((k) => [k, Math.max(...all.map((r) => widthOf(r[k])))])) as Record<keyof Row, number>
  const lines = all.map((r) =>
    keys
      .map((k) => pad(r[k], width[k]))
      .join('  ')
      .trimEnd(),
  )
  return { lines, names: sorted.map((r) => r.tmux) }
}

export function listingRows(panes: string, sessions: SessionListing[], home: string, prefix: string): string[] {
  const table = listingTable(panes, sessions, home, prefix)
  return table.names.length > 0 ? table.lines : [t('sessionList.empty')]
}

export interface Selection {
  at: number
  attach?: true
  quit?: true
}

function keysOf(chunk: string): string[] {
  const keys: string[] = []
  const chars = Array.from(chunk)
  for (let i = 0; i < chars.length; i++) {
    const arrow = chars[i] === '\x1b' && chars[i + 1] === '[' && 'ABCD'.includes(chars[i + 2] ?? 'x')
    if (arrow) {
      keys.push(chars.slice(i, i + 3).join(''))
      i += 2
    } else keys.push(chars[i] ?? '')
  }
  return keys
}

export function selectionKeys(chunk: string, from: number, count: number): Selection {
  let at = from
  for (const key of keysOf(chunk)) {
    if (key === '\x03' || key === 'q' || key === '\x1b') return { at, quit: true }
    if (key === '\r' || key === '\n') return { at, attach: true }
    if (key === '\x1b[A' || key === 'k') at = at === 0 ? count - 1 : at - 1
    if (key === '\x1b[B' || key === 'j') at = (at + 1) % count
  }
  return { at }
}

export interface PickerIo {
  write: (text: string) => void
  warn: (text: string) => void
  setRaw: (on: boolean) => void
  onKey: (handler: (chunk: string) => void) => void
  attach: (name: string) => number
}

export function runPicker(table: ListingTable, io: PickerIo): Promise<number> {
  const header = table.lines[0] ?? ''
  const rows = table.lines.slice(1)
  let at = 0
  let drawn = 0
  const draw = () => {
    const body = [`  ${header}`, ...rows.map((line, i) => (i === at ? `\x1b[1m> ${line}\x1b[0m` : `  ${line}`)), `  ${t('sessionList.hint')}`]
    io.write((drawn > 0 ? `\x1b[${String(drawn)}A` : '') + body.map((line) => `\x1b[2K${line}\n`).join(''))
    drawn = body.length
  }
  return new Promise((resolve) => {
    const finish = (code: number) => {
      io.write('\x1b[?25h')
      io.setRaw(false)
      resolve(code)
    }
    io.write('\x1b[?25l')
    io.setRaw(true)
    draw()
    io.onKey((chunk) => {
      const next = selectionKeys(chunk, at, rows.length)
      at = next.at
      if (next.quit === true) {
        finish(0)
        return
      }
      if (next.attach !== true) {
        draw()
        return
      }
      const name = table.names[at] ?? ''
      const code = io.attach(name)
      if (code !== 0) io.warn(t('sessionList.attachFailed', { name }))
      finish(code)
    })
  })
}

export interface SessionListOptions {
  home: string
  userHome: string
  prefix: string
  plain: boolean
  exec: Exec
  write: (line: string) => void
  warn: (line: string) => void
  interactive?: (table: ListingTable) => Promise<number>
}

async function fetchSessions(home: string, warn: (line: string) => void): Promise<SessionListing[]> {
  try {
    const res = await fetch('http://localhost/sessions', { unix: localEndpoint(home).socketPath, signal: AbortSignal.timeout(3000) })
    return (await res.json()) as SessionListing[]
  } catch {
    warn(t('sessionList.agentSilent'))
    return []
  }
}

export async function runSessionList(o: SessionListOptions): Promise<number> {
  const sessions = await fetchSessions(o.home, o.warn)
  const panes = await o.exec(['tmux', 'list-panes', '-a', '-F', PANE_FORMAT])
  const table = listingTable(panes.code === 0 ? panes.out : '', sessions, o.userHome, o.prefix)
  if (table.names.length === 0) {
    o.write(t('sessionList.empty'))
    return 0
  }
  if (o.plain || !o.interactive) {
    for (const line of table.lines) o.write(line)
    return 0
  }
  return o.interactive(table)
}
