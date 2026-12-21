import { intentSchema } from '@scherff/sdk'
import type { Intent, IntentResult } from '@scherff/sdk'
import type { AdapterBackend } from './bus/adapter-context'
import { refuse } from './input/common'
import type { ActionHandlers } from './input/common'
import type { Input } from './input/create-input'
import type { Store } from './store/store'
import type { Control } from './control/create-control'

type Perform = (action: unknown) => Promise<IntentResult>

export interface BackendParts {
  store: Store
  input: Input
  control: Control
  actions: ActionHandlers[]
}

function mergeActions(maps: ActionHandlers[]): Record<string, Perform | undefined> {
  const merged: Record<string, Perform | undefined> = {}
  for (const map of maps) {
    for (const [type, handler] of Object.entries(map) as [string, Perform][]) {
      if (type in merged) throw new Error(`action ${type} is handled by two modules`)
      merged[type] = handler
    }
  }
  return merged
}

export function createBackend(parts: BackendParts): AdapterBackend {
  const { store, input, control } = parts
  const performers = mergeActions(parts.actions)
  const perform = (action: { type: string }): Promise<IntentResult> => {
    const handler = performers[action.type]
    return handler === undefined ? Promise.resolve(refuse('not_supported')) : handler(action)
  }
  const send = async (raw: Intent, adapterId: string): Promise<IntentResult> => {
    const parsed = intentSchema.safeParse(raw)
    if (!parsed.success) return refuse('invalid_command', { field: 'intent' })
    const intent = parsed.data
    switch (intent.type) {
      case 'userMessage':
        return input.intents.userMessage(intent, adapterId)
      case 'userEdit':
        return input.intents.userEdit(intent)
      case 'uploadFile':
        return input.intents.uploadFile(intent, adapterId)
      case 'sendFiles':
        return input.intents.sendFiles(intent, adapterId)
      case 'readMark':
        return input.intents.readMark(intent)
      case 'readMarkMany':
        return input.intents.readMarkMany(intent)
      case 'perform':
        return perform(intent.action)
      case 'invokeAction': {
        const stored = await store.actions.get(intent.actionId)
        if (stored === undefined) return refuse('action_stale')
        const message = await store.messages.get(stored.messageId)
        return message === undefined || message.deletedAt !== undefined ? refuse('action_stale') : perform(stored.action)
      }
    }
  }
  return {
    send,
    dashboard: () => control.dashboard.state(),
    pastSessions: (machineId, cwd, limit, provider) => control.pastSessions(machineId, cwd, limit, provider),
    term: input.term,
  }
}
