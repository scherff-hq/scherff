import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { runCommand, type Exec, type SpawnControl, controlSpawner } from '../../src/index'

export const tmuxRequired = process.env.SCHERFF_REQUIRE_TMUX === '1'

export const tmuxAvailable = Bun.which('tmux') !== null

export interface PrivateTmux {
  socket: string
  prefix: string
  dir: string
  exec: Exec
  spawn: SpawnControl
  start(): Promise<void>
  script(name: string, body: string): string
  dispose(): Promise<void>
}

const SOCKET_PATTERN = /^sh-test-[a-z0-9]+$/

export function privateTmux(): PrivateTmux {
  const id = Math.random().toString(36).slice(2, 10)
  const socket = `sh-test-${id}`
  if (!SOCKET_PATTERN.test(socket)) throw new Error('refusing to use a tmux socket that is not private')
  const base = ['tmux', '-L', socket, '-f', '/dev/null']
  const dir = mkdtempSync('/tmp/sh-')
  const exec: Exec = (cmd) => {
    if (cmd[0] !== 'tmux') return runCommand(cmd)
    const rest = cmd[1] === '-L' ? cmd.slice(3) : cmd.slice(1)
    return runCommand([...base, ...rest])
  }
  return {
    socket,
    prefix: `shtest${id}-`,
    dir,
    exec,
    spawn: controlSpawner(base),
    async start() {
      const made = await exec(['tmux', 'new-session', '-d', '-s', 'anchor', 'sleep 3600'])
      if (made.code !== 0) throw new Error(`private tmux server did not start: ${made.out}`)
    },
    script(name, body) {
      const path = join(dir, name)
      writeFileSync(path, `#!/bin/sh\n${body}\n`)
      chmodSync(path, 0o755)
      return path
    },
    async dispose() {
      await runCommand(['tmux', '-L', socket, 'kill-server'])
      rmSync(join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${String(process.getuid?.() ?? 0)}`, socket), { force: true })
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function waitUntil(check: () => boolean | Promise<boolean>, ms = 10_000): Promise<boolean> {
  for (let waited = 0; waited < ms; waited += 25) {
    if (await check()) return true
    await Bun.sleep(25)
  }
  return check()
}
