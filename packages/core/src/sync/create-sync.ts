import type { ControlDeps } from '../control/common'
import type { Launch } from '../control/launch'
import type { FlowExtension } from '../flow/session-flow'
import type { ActionHandlers } from '../input/common'
import { HubSync } from './hub-sync'
import { LaunchSync } from './launch-sync'
import { inside } from './paths'
import { SyncRequests } from './sync-requests'

export interface RepoSync {
  sync: HubSync
  actions: ActionHandlers
  extension: FlowExtension
  attach(): () => void
}

export function createRepoSync(deps: ControlDeps, launch: Launch): RepoSync {
  const { config, directory, links, store, clock } = deps
  const sync = new HubSync({
    activity: (remote) => directory.repoActivity(remote),
    command: (machineId, name, args) => links.command(machineId, name, args),
    online: (machineId) => links.isOnline(machineId),
    busy: (machineId, path) => directory.sessionsOf(machineId).some((s) => s.connected && s.status !== 'ended' && (inside(s.cwd, path) || inside(path, s.cwd))),
    machineName: async (machineId) => (await deps.machines()).find((m) => m.id === machineId)?.name ?? machineId,
    settings: store.settings,
    clock,
    timeoutMs: config.syncTimeoutSeconds === undefined ? undefined : config.syncTimeoutSeconds * 1000,
  })
  const launchSync = new LaunchSync(deps, sync, launch)
  if (config.syncTimeoutSeconds !== undefined) launch.gate = launchSync.gate
  const requests = new SyncRequests({ links, directory, machines: deps.machines, sync, log: deps.log })
  return { sync, actions: { 'sync.choose': launchSync.choose() }, extension: launchSync.extension(), attach: () => requests.attach() }
}
