import { RpcError } from '@scherff/protocol'
import type { CommandArgs } from '@scherff/protocol'
import type { IntentResult } from '@scherff/sdk'
import { OK, failureOf, refuse } from '../input/common'
import type { ActionHandlers } from '../input/common'
import { isRefusal, maskedReason, target } from './common'
import type { ControlDeps } from './common'

type OwnAgentCommand = 'acpAdd' | 'acpMode' | 'acpRemove'

export function ownAgentActions(deps: ControlDeps): ActionHandlers {
  const run = async <N extends OwnAgentCommand>(machineId: string, name: N, args: CommandArgs<N>): Promise<IntentResult> => {
    const machine = await target(deps, machineId)
    if (isRefusal(machine)) return machine
    if (deps.links.ownAgentsOf(machine.id) === undefined) return refuse('not_implemented')
    try {
      await deps.links.command(machine.id, name, args)
      deps.refresh()
      return OK
    } catch (e) {
      const { code, params, detail } = e instanceof RpcError ? (e.error ?? {}) : {}
      if (code === 'provider_failed' && detail !== undefined)
        return refuse('own_agent_failed', { provider: String(params?.provider ?? ''), error: maskedReason(e) })
      return failureOf(e, deps.log('control'))
    }
  }
  return {
    'ownAgent.add': ({ machineId, label, command, env }) => run(machineId, 'acpAdd', { label, command, env }),
    'ownAgent.setMode': ({ machineId, provider, mode }) => run(machineId, 'acpMode', { provider, mode }),
    'ownAgent.remove': ({ machineId, provider, confirm }) => (confirm ? run(machineId, 'acpRemove', { provider }) : Promise.resolve(refuse('remove_confirm'))),
  }
}
