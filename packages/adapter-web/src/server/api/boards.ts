import type { CoreEvent } from '@scherff/sdk'
import { boardPatch } from '@scherff/client/schemas'
import { understandsPatches } from './compat'
import type { HubSocket } from './socket'

type BoardEvent = Extract<CoreEvent, { type: 'dashboard.updated' }>

export class Boards {
  private latest: BoardEvent | undefined
  private readonly shown = new WeakMap<HubSocket, number>()

  next(event: BoardEvent, whole: string): (socket: HubSocket) => string {
    const before = this.latest
    this.latest = event
    let patch: string | undefined
    return (socket) => {
      const patchable = before !== undefined && this.shown.get(socket) === before.seq && understandsPatches(socket.data.api)
      this.shown.set(socket, event.seq)
      if (!patchable) return whole
      patch ??= JSON.stringify({ kind: 'dashboard', seq: event.seq, patch: boardPatch(before.state, event.state) })
      return patch
    }
  }

  upToDate(socket: HubSocket): void {
    if (this.latest !== undefined) this.shown.set(socket, this.latest.seq)
  }

  forget(): void {
    this.latest = undefined
  }
}
