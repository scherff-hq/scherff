import type { InterruptedSession } from '@scherff/protocol'
import type { ControlDeps } from './common'
import type { Launch } from './launch'

export const REOPEN_DELAY_MS = 20_000

export class Reopen {
  private readonly waiting = new Map<string, unknown>()
  private readonly running = new Set<string>()

  constructor(
    private readonly deps: ControlDeps,
    private readonly launch: Launch,
  ) {}

  attach(): () => void {
    const off = this.deps.links.onMessage('hello', (machineId, { interrupted }) => {
      this.cancel(machineId)
      if (interrupted !== undefined && interrupted.length > 0 && !this.running.has(machineId)) this.schedule(machineId, interrupted)
    })
    return () => {
      off()
      for (const machineId of [...this.waiting.keys()]) this.cancel(machineId)
    }
  }

  private cancel(machineId: string): void {
    this.deps.clock.clearTimeout(this.waiting.get(machineId))
    this.waiting.delete(machineId)
  }

  private schedule(machineId: string, sessions: InterruptedSession[]): void {
    const handle = this.deps.clock.setTimeout(() => {
      this.waiting.delete(machineId)
      this.running.add(machineId)
      this.deps.tracker.track(
        this.reopenAll(machineId, sessions).finally(() => {
          this.running.delete(machineId)
        }),
      )
    }, REOPEN_DELAY_MS)
    this.waiting.set(machineId, handle)
  }

  private async reopenAll(machineId: string, sessions: InterruptedSession[]): Promise<void> {
    const { directory, links } = this.deps
    for (const { sessionId, cwd } of sessions) {
      if (!links.isOnline(machineId)) return
      if (directory.ownerOf(sessionId) !== machineId || directory.bySessionId(sessionId)?.connected === true) continue
      await this.launch.reopen(machineId, sessionId, cwd)
    }
  }
}
