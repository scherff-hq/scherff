import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { ModelChoice } from '../accounts/accounts'
import { claudeModelId } from '../claude/models'
import { scherffHome } from '../config/home'
import type { SessionHint } from '../sessions/session-table'
import type { Exec } from '../util/exec'
import { DIALOGS, LOGIN_NEEDLES, NOT_LOGGED_IN, POLL_MS, READY_NEEDLE, selectedLine, type Dialog } from './startup-prompts'

export const DEFAULT_TMUX_PREFIX = 'scherff-'
export const PANE_COLUMNS = 200
export const PANE_ROWS = 50
export const POLL_TIMEOUT_MS = 30_000
export const MAX_PARENT_DEPTH = 16
export const DEFAULT_WRAPPER = join(import.meta.dir, '..', '..', 'bin', 'claude-scherff.ts')

export type LaunchHint = SessionHint

export interface LauncherOptions {
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  registered?: (tag: string) => boolean
  newId?: () => string
  path?: string
  prefix?: string
  home?: string
}

const NAME_LIMIT = 40

export function cleanName(name: string | undefined): string | undefined {
  const stripped = (name ?? '')
    .replace(/\p{Cc}/gu, '')
    .trim()
    .replace(/^-+/, '')
    .trim()
  const clean = Array.from(stripped).slice(0, NAME_LIMIT).join('').trim()
  return clean || undefined
}

export function sessionName(prefix: string, tag: string): string {
  return `${prefix}${tag.slice(0, 8)}`
}

function modelFlags(model: ModelChoice | undefined): string[] {
  if (model === undefined) return []
  return ['--model', model.id, ...(model.effort === undefined ? [] : ['--effort', model.effort])]
}

function hintOf(sessionId: string | undefined, name: string | undefined, account: string | undefined, choice: ModelChoice | undefined): LaunchHint {
  const model = claudeModelId(choice?.id, choice?.effort)
  return {
    ...(sessionId ? { sessionId } : {}),
    ...(name ? { name } : {}),
    ...(account ? { account } : {}),
    ...(model === undefined ? {} : { model }),
  }
}

const realSleep = (ms: number) => Bun.sleep(ms)

export class Launcher {
  readonly expected = new Map<string, LaunchHint>()
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly registered: (tag: string) => boolean
  private readonly newId: () => string
  private readonly path: string | undefined
  private readonly prefix: string
  private readonly home: string

  constructor(
    private readonly exec: Exec,
    private readonly wrapperPath: string = DEFAULT_WRAPPER,
    opts: LauncherOptions = {},
  ) {
    this.sleep = opts.sleep ?? realSleep
    this.now = opts.now ?? Date.now
    this.registered = opts.registered ?? (() => false)
    this.newId = opts.newId ?? randomUUID
    this.path = opts.path
    this.prefix = opts.prefix ?? DEFAULT_TMUX_PREFIX
    this.home = opts.home ?? scherffHome()
  }

  startNew(cwd: string, name?: string, accountId?: string, model?: ModelChoice): Promise<string> {
    return this.launch(cwd, [], name, undefined, accountId, model)
  }

  async resume(cwd: string, sessionId: string, accountId?: string, name?: string, model?: ModelChoice): Promise<void> {
    await this.launch(cwd, ['--resume', sessionId], name, sessionId, accountId, model)
  }

  private async launch(cwd: string, args: string[], name?: string, sessionId?: string, accountId?: string, model?: ModelChoice): Promise<string> {
    const tag = this.newId()
    const session = sessionName(this.prefix, tag)
    const since = this.now()
    const cmd = [this.wrapperPath, ...args]
    const clean = cleanName(name)
    if (clean) cmd.push('-n', clean)
    cmd.push(...modelFlags(model))
    const env = this.path ? ['-e', `PATH=${this.path}`] : []
    if (accountId) env.push('-e', `SCHERFF_ACCOUNT=${accountId}`)
    if (model?.context !== undefined) env.push('-e', `SCHERFF_MODEL_CONTEXT=${String(model.context)}`)
    if (model?.output !== undefined) env.push('-e', `SCHERFF_MODEL_OUTPUT=${String(model.output)}`)
    this.expected.set(tag, hintOf(sessionId, clean, accountId, model))
    const size = ['-x', String(PANE_COLUMNS), '-y', String(PANE_ROWS)]
    const created = await this.exec([
      'tmux',
      'new-session',
      '-d',
      ...size,
      '-s',
      session,
      '-c',
      cwd,
      ...env,
      '-e',
      `SCHERFF_TAG=${tag}`,
      '-e',
      'SCHERFF_LAUNCHED=1',
      '-e',
      `SCHERFF_DIR=${this.home}`,
      ...cmd,
    ]).catch((e: unknown) => {
      this.expected.delete(tag)
      throw e
    })
    if (created.code !== 0) {
      this.expected.delete(tag)
      throw new Error(`tmux new-session failed: ${created.out}`)
    }
    await this.acceptDialogs(session, tag, since).catch((e: unknown) => {
      this.expected.delete(tag)
      throw e
    })
    return tag
  }

  async isHosted(tag: string, pid: number | undefined): Promise<boolean> {
    if (pid === undefined) return false
    const panes = await this.exec(['tmux', 'list-panes', '-s', '-t', `=${sessionName(this.prefix, tag)}`, '-F', '#{pane_pid} #{pane_start_command}'])
    if (panes.code !== 0) return false
    const roots = new Set<number>()
    for (const line of panes.out.split('\n')) {
      const [first, ...rest] = line.trim().split(' ')
      const panePid = Number(first)
      if (Number.isInteger(panePid) && panePid > 1 && rest.join(' ').includes(this.wrapperPath)) roots.add(panePid)
    }
    let current = pid
    for (let depth = 0; depth < MAX_PARENT_DEPTH && current > 1; depth++) {
      if (roots.has(current)) return true
      const parent = await this.exec(['ps', '-o', 'ppid=', '-p', String(current)])
      const next = Number(parent.out.trim())
      if (parent.code !== 0 || !Number.isInteger(next)) return false
      current = next
    }
    return false
  }

  async stop(tag: string): Promise<void> {
    const name = sessionName(this.prefix, tag)
    const r = await this.exec(['tmux', 'kill-session', '-t', `=${name}`])
    if (r.code !== 0) throw new Error(`tmux kill-session failed for ${name}`)
  }

  async isDetached(tag: string): Promise<boolean> {
    const attached = await this.exec(['tmux', 'display-message', '-p', '-t', `=${sessionName(this.prefix, tag)}:`, '#{session_attached}'])
    return attached.code === 0 && attached.out.trim() === '0'
  }

  async stopIfDetached(tag: string): Promise<boolean> {
    if (!(await this.isDetached(tag))) return false
    const killed = await this.exec(['tmux', 'kill-session', '-t', `=${sessionName(this.prefix, tag)}`])
    return killed.code === 0
  }

  async close(tag: string, pane?: string): Promise<boolean> {
    let name = sessionName(this.prefix, tag)
    if (pane !== undefined) {
      const r = await this.exec(['tmux', 'display-message', '-p', '-t', pane, '#{session_name}'])
      name = r.code === 0 ? r.out.trim() : ''
    }
    if (!name.startsWith(this.prefix)) return false
    const killed = await this.exec(['tmux', 'kill-session', '-t', `=${name}`])
    return killed.code === 0
  }

  private async acceptDialogs(session: string, tag: string, since: number): Promise<void> {
    const done = new Set<Dialog>()
    while (this.now() - since < POLL_TIMEOUT_MS) {
      if (this.registered(tag)) return
      const pane = await this.exec(['tmux', 'capture-pane', '-p', '-t', session])
      if (pane.code !== 0) throw new Error(`session ${session} exited before it became ready`)
      if (pane.out.includes(READY_NEEDLE)) return
      if (LOGIN_NEEDLES.some((n) => pane.out.includes(n))) {
        await this.exec(['tmux', 'kill-session', '-t', `=${session}`])
        throw new Error(`${NOT_LOGGED_IN}: ${session}`)
      }
      await this.answerDialogs(session, pane.out, done)
      await this.sleep(POLL_MS)
    }
    throw new Error(`session ${session} did not become ready in ${String(POLL_TIMEOUT_MS)} ms`)
  }

  private async answerDialogs(session: string, screen: string, done: Set<Dialog>): Promise<void> {
    for (const d of DIALOGS) {
      if (done.has(d) || !screen.includes(d.needle)) continue
      const keys = 'keys' in d ? d.keys : selectedLine(screen)?.includes(d.choose) ? ['Enter'] : ['Down']
      if (keys.includes('Enter')) done.add(d)
      await this.exec(['tmux', 'send-keys', '-t', session, ...keys])
      if (!('keys' in d)) break
    }
  }
}
