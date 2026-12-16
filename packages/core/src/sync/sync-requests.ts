import { randomUUID } from 'node:crypto'
import { SYNC_NAME_MAX } from '@scherff/protocol'
import type { SyncReply } from '@scherff/protocol'
import type { Links } from '../links/links'
import type { SessionDirectory } from '../sessions/directory'
import type { Machine } from '../wire/machine-registry'
import { claims, favoriteRepoAt } from './paths'
import type { HubSync } from './hub-sync'
import type { SyncChoice, SyncOutcome } from './sync-notices'

export interface SyncRequestsDeps {
  links: Links
  directory: SessionDirectory
  machines: () => Promise<Machine[]>
  sync: HubSync
  log: (scope: string) => (e: unknown) => void
}

interface Request {
  requestId: string
  cwd: string
  choice?: SyncChoice | undefined
  token?: string | undefined
  remote?: string | undefined
}

interface Held {
  token: string
  remote: string
}

export class SyncRequests {
  private readonly held = new Map<string, Held>()
  private readonly failure: (e: unknown) => void

  constructor(private readonly deps: SyncRequestsDeps) {
    this.failure = deps.log('sync')
  }

  attach(): () => void {
    return this.deps.links.onMessage('syncRequest', (machineId, msg) => {
      this.handle(machineId, msg).catch(this.failure)
    })
  }

  async handle(machineId: string, request: Request): Promise<void> {
    const key = `${machineId}\n${request.cwd}`
    const held = this.held.get(key)
    const resumed = request.choice !== undefined && held !== undefined && held.token === request.token ? held : undefined
    if (resumed) this.held.delete(key)
    const remote = resumed?.remote ?? this.remoteFor(machineId, request.cwd) ?? (await this.claimed(request.remote))
    const outcome = remote === undefined ? undefined : await this.run(machineId, request.cwd, remote, resumed === undefined ? undefined : request.choice)
    const reply: Omit<SyncReply, 'type'> = { requestId: request.requestId, ...this.body(key, remote, outcome) }
    this.deps.links.syncReply(machineId, reply)
  }

  private async run(machineId: string, cwd: string, remote: string, choice: SyncChoice | undefined): Promise<SyncOutcome | undefined> {
    try {
      return await this.deps.sync.sync(machineId, cwd, remote, choice)
    } catch (e) {
      this.failure(e)
      return undefined
    }
  }

  private body(key: string, remote: string | undefined, outcome: SyncOutcome | undefined): Pick<SyncReply, 'notices' | 'choice'> {
    if (outcome === undefined) return {}
    if (outcome.kind === 'pulled' || outcome.kind === 'kept') {
      return outcome.notices.length === 0 ? {} : { notices: outcome.notices }
    }
    if (outcome.kind === 'choice' && remote !== undefined) {
      const token = randomUUID()
      this.held.set(key, { token, remote })
      return { choice: { name: outcome.machine.slice(0, SYNC_NAME_MAX), token } }
    }
    return {}
  }

  private remoteFor(machineId: string, cwd: string): string | undefined {
    return favoriteRepoAt(this.deps.links.favorites(machineId), cwd) ?? this.deps.directory.remoteAt(machineId, cwd)
  }

  private async claimed(remote: string | undefined): Promise<string | undefined> {
    if (remote === undefined) return undefined
    for (const machine of await this.deps.machines()) if (claims(this.deps.links.favorites(machine.id), remote)) return remote
    return undefined
  }
}
