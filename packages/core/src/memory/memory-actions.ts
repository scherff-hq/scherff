import type { ControlDeps } from '../control/common'
import { isRefusal, target } from '../control/common'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers } from '../input/common'
import type { HubRepo } from './hub-repo'
import { hubRetired, setHubRetired } from './memory-store'

export function memoryActions(deps: ControlDeps, repo: HubRepo): ActionHandlers {
  const failure = deps.log('memory')
  return {
    'memory.moveLink': async (action) => {
      const machine = await target(deps, action.machineId)
      if (isRefusal(machine)) return machine
      try {
        const { accountId, entry, provider } = action
        const { backup } = await deps.links.command(machine.id, 'memoryMoveLink', { provider, accountId, entry })
        await deps.chat.notice('memory_moved', { entry, backup })
        deps.refresh()
        return OK
      } catch (e) {
        return failureOf(e, failure)
      }
    },
    'memory.widen': async (action) => {
      const machine = await target(deps, action.machineId)
      if (isRefusal(machine)) return machine
      try {
        const { added } = await deps.links.command(machine.id, 'memoryWiden', {})
        if (added.length > 0) await deps.chat.notice('memory_widened', { paths: added.join(', ') })
        deps.refresh()
        return OK
      } catch (e) {
        return failureOf(e, failure)
      }
    },
    'memory.removeHubCopy': async (action) => {
      if (!(await hubRetired(deps.store.settings))) return refuse('memory_not_retired')
      if (!action.confirm) return refuse('remove_confirm')
      try {
        const path = repo.exists() ? repo.moveAside(new Date(deps.clock.now())) : undefined
        await setHubRetired(deps.store.settings, false)
        repo.setReadOnly(false)
        if (path !== undefined) await deps.chat.notice('memory_hub_copy_moved', { path })
        deps.refresh()
        return OK
      } catch (e) {
        return failureOf(e, failure)
      }
    },
  }
}
