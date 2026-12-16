import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AccountManager, AgentState, type AccountEntry, type ExecOptions, type LoginResult } from '../../src/index'
import { accountRoots } from './accounts'
import { TimerClock } from './timer-clock'
import { tempDir } from './sessions'

export const URL = 'https://claude.com/cai/oauth/authorize?code=true&client_id=abc&state=s3cr3t'
export const PANE = `Opening browser to sign in…\nIf the browser didn't open, visit: ${URL}\nPaste code here if prompted >`
export const CODE = 'abc123#def456'
export const ID = 'a1b2c3d4'
export const PREFIX = 'tst-'
export const SESSION = `${PREFIX}login-${ID}`

export interface AuthCall {
  cmd: string[]
  dir: string | undefined
  tag: string | undefined
}

export interface SetupOpts {
  accounts?: AccountEntry[]
  defaultEmail?: string
  loginEmail?: string
  sendKeysCode?: number
  newSessionCode?: number
  logoutCode?: number
  logoutHangs?: boolean
  sessions?: string
  hold?: Record<string, Promise<void>>
  holdDefaultStatus?: Promise<void>
  ids?: string[]
  withOnError?: boolean
  home?: string
}

export function setupLogin(opts: SetupOpts = {}) {
  const { root, scherffHome, home } = accountRoots(opts.accounts)
  const state = new AgentState(join(tempDir(), 'state.json'))
  const clock = new TimerClock()
  const execs: string[][] = []
  const auth: AuthCall[] = []
  let pane: string | null = ''
  let codeTyped = false
  const authReply = async (options: ExecOptions | undefined, cmd: string[]) => {
    const env = options?.env ?? {}
    auth.push({ cmd, dir: env.CLAUDE_CONFIG_DIR, tag: env.SCHERFF_TAG })
    if (cmd[2] === 'logout') return opts.logoutHangs === true ? new Promise<never>(() => undefined) : { code: opts.logoutCode ?? 0, out: '' }
    const loggedOut = { code: 1, out: '{"loggedIn":false}' }
    if (env.CLAUDE_CONFIG_DIR === undefined) {
      await opts.holdDefaultStatus
      const email = opts.defaultEmail
      return email === undefined ? loggedOut : { code: 0, out: JSON.stringify({ loggedIn: true, email, subscriptionType: 'max' }) }
    }
    const email = opts.loginEmail
    const done = codeTyped && email !== undefined
    return done ? { code: 0, out: JSON.stringify({ loggedIn: true, email, subscriptionType: 'pro' }) } : loggedOut
  }
  const sockets: (string | undefined)[] = []
  const tmuxReply = async (cmd: string[]) => {
    const held = opts.hold?.[cmd[1] ?? '']
    if (held) await held
    if (cmd[1] === 'new-session' && opts.newSessionCode !== undefined) return { code: opts.newSessionCode, out: '' }
    if (cmd[1] === 'list-sessions') return { code: 0, out: opts.sessions ?? '' }
    if (cmd[1] === 'capture-pane') return pane === null ? { code: 1, out: '' } : { code: 0, out: pane }
    if (cmd[1] === 'send-keys' && cmd.includes('-l')) {
      const code = opts.sendKeysCode ?? 0
      if (code === 0) codeTyped = true
      return { code, out: '' }
    }
    return { code: 0, out: '' }
  }
  const exec = async (full: string[], options?: ExecOptions) => {
    if (full[0] !== 'tmux') return authReply(options, full)
    const socket = full[1] === '-L' ? full[2] : undefined
    const cmd = full[1] === '-L' ? ['tmux', ...full.slice(3)] : full
    sockets.push(socket)
    execs.push(cmd)
    return tmuxReply(cmd)
  }
  const errors: unknown[] = []
  const urls: string[] = []
  const done: LoginResult[] = []
  const events = {
    onUrl: (url: string) => {
      urls.push(url)
      return Promise.resolve()
    },
    onDone: (result: LoginResult) => {
      done.push(result)
      return Promise.resolve()
    },
  }
  const manager = new AccountManager({
    exec,
    state,
    clock,
    scherffHome,
    home: opts.home ?? home,
    bin: '/bin/claude',
    tmuxPrefix: PREFIX,
    newId: () => opts.ids?.shift() ?? ID,
    ...(opts.withOnError === false ? {} : { onError: (e: unknown) => errors.push(e) }),
  })
  const dir = join(scherffHome, 'accounts', ID)
  const configAccounts = () => (JSON.parse(readFileSync(join(scherffHome, 'agent.json'), 'utf8')) as { accounts: AccountEntry[] }).accounts
  return {
    root,
    scherffHome,
    home,
    dir,
    state,
    clock,
    execs,
    sockets,
    auth,
    errors,
    urls,
    done,
    events,
    manager,
    configAccounts,
    setPane: (p: string | null) => {
      pane = p
    },
    tmux: (sub: string) => execs.filter((c) => c[1] === sub),
    logouts: () => auth.filter((c) => c.cmd[2] === 'logout').map((c) => c.dir),
    dirExists: () => existsSync(dir),
  }
}

export type LoginSetup = ReturnType<typeof setupLogin>

export async function toAwaitingCode(a: LoginSetup): Promise<void> {
  a.manager.startLogin(a.events)
  await a.clock.advance(0)
  a.setPane(PANE)
  await a.clock.advance(1_000)
}

export function orphanDir(a: LoginSetup, id: string): string {
  const dir = join(a.scherffHome, 'accounts', id)
  mkdirSync(dir, { recursive: true })
  return dir
}
