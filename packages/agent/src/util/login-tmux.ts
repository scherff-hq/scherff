import type { Exec } from './exec'

const loginSocket = (prefix: string): string => `${prefix}login`

export function onLoginServer(exec: Exec, prefix: string): Exec {
  const socket = loginSocket(prefix)
  return (cmd, options) => (cmd[0] === 'tmux' ? exec(['tmux', '-L', socket, ...cmd.slice(1)], options) : exec(cmd, options))
}
