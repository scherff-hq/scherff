import type { AcpChild, SpawnChild } from './types'

export const spawnChild: SpawnChild = (cmd, options) => {
  const proc = Bun.spawn(cmd, {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
  })
  const child: AcpChild = {
    pid: proc.pid,
    stdin: {
      write: (text) => {
        void proc.stdin.write(text)
        void proc.stdin.flush()
      },
      end: () => {
        void proc.stdin.end()
      },
    },
    stdout: proc.stdout,
    stderr: proc.stderr,
    exited: proc.exited,
    kill: (signal) => {
      proc.kill(signal)
    },
  }
  return child
}
