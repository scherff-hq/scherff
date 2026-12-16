import type { SessionInfo } from '@scherff/protocol'

export interface AwakeProcess {
  kill(): void
  exited: Promise<unknown>
}

export interface CaffeinateOptions {
  platform?: string
  spawn?: (cmd: string[]) => AwakeProcess
}

const spawnDetached = (cmd: string[]): AwakeProcess => Bun.spawn(cmd, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })

export function caffeinate(options: CaffeinateOptions = {}): AwakeProcess {
  const platform = options.platform ?? process.platform
  if (platform !== 'darwin') throw new Error('keepAwake is only supported on macOS')
  return (options.spawn ?? spawnDetached)(['caffeinate', '-i', '-w', String(process.pid)])
}

export const hasLiveSession = (sessions: SessionInfo[]) => sessions.some((s) => s.connected && s.status !== 'ended')

export class KeepAwake {
  private child: AwakeProcess | undefined

  constructor(private readonly spawn: () => AwakeProcess = caffeinate) {}

  get active(): boolean {
    return this.child !== undefined
  }

  set(on: boolean): void {
    if (on && !this.child) {
      const child = this.spawn()
      this.child = child
      void child.exited.then(() => {
        if (this.child === child) this.child = undefined
      })
    } else if (!on && this.child) {
      this.child.kill()
      this.child = undefined
    }
  }
}
