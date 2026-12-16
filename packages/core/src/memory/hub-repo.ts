import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

export const HUB_GIT_DIR = 'git'
export const HUB_REPO_NAME = 'memory.git'
export const HUB_REPO_ROUTE = '/memory.git/'
export const HUB_REPO_BRANCH = 'main'
export const HUB_REPO_MOVED_PREFIX = 'memory.git.removed-'

export interface HubRepo {
  readonly gitAvailable: boolean
  readonly root: string
  readonly dir: string
  readonly readOnly: boolean
  exists(): boolean
  ensure(): Promise<void>
  setReadOnly(on: boolean): void
  moveAside(now: Date): string
}

async function git(args: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) throw new Error(`git ${args.join(' ')} failed: ${(err || out).trim()}`)
}

function stamp(now: Date): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  const date = `${p(now.getUTCFullYear(), 4)}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}`
  const time = `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`
  return `${date}-${time}`
}

const PUSH_RULES: readonly (readonly [string, string])[] = [
  ['http.receivepack', 'true'],
  ['receive.denyNonFastForwards', 'true'],
  ['receive.denyDeletes', 'true'],
]

export function createHubRepo(home: string, which: (bin: string) => string | null = Bun.which): HubRepo {
  const root = join(home, HUB_GIT_DIR)
  const dir = join(root, HUB_REPO_NAME)
  let readOnly = false
  return {
    gitAvailable: which('git') !== null,
    root,
    dir,
    get readOnly() {
      return readOnly
    },
    exists: () => existsSync(dir),
    async ensure() {
      if (!existsSync(dir)) {
        mkdirSync(root, { recursive: true })
        await git(['init', '-q', '--bare', `--initial-branch=${HUB_REPO_BRANCH}`, dir], root)
      }
      for (const [key, value] of PUSH_RULES) await git(['config', key, value], dir)
    },
    setReadOnly(on) {
      readOnly = on
    },
    moveAside(now) {
      const target = join(root, `${HUB_REPO_MOVED_PREFIX}${stamp(now)}`)
      renameSync(dir, target)
      return target
    },
  }
}
