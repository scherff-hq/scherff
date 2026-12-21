import { RpcError } from '@scherff/protocol'
import { OK, refuse } from '../input/common'
import type { ActionHandler, Refusal } from '../input/common'
import { isRefusal, maskedReason, target } from './common'
import type { ControlDeps } from './common'

function failure(e: unknown, key: string, log: (e: unknown) => void): Refusal {
  if (e instanceof RpcError && e.kind === 'remote' && e.error !== undefined) return refuse(e.error.code)
  log(new Error(maskedReason(e).split(key).join('***')))
  return refuse('not_ready')
}

export function connectionAddAction(deps: ControlDeps): ActionHandler<'connection.add'> {
  return async ({ machineId, kind, label, key }) => {
    const machine = await target(deps, machineId)
    if (isRefusal(machine)) return machine
    if (!deps.links.supportsConnections(machine.id)) return refuse('connection_no_machine_support')
    try {
      await deps.links.command(machine.id, 'connectionAdd', { kind, label, key })
    } catch (e) {
      return failure(e, key, deps.log('control'))
    }
    deps.refresh()
    return OK
  }
}
