import type { Locale } from '@scherff/sdk'
import type { Records } from '../bus/records'
import type { ModelRelay } from '../connections/model-proxy'
import type { ConnectionHub } from '../control/connections'
import type { Dashboard } from '../control/dashboard'
import type { Store } from '../store/store'
import type { ToolkitSecrets } from '../toolkit/secrets'
import type { Clock } from '../util/clock'

export interface ChatDeps {
  store: Store
  records: Records
  ask: ModelRelay['ask']
  secrets: ToolkitSecrets
  dashboard: Pick<Dashboard, 'schedule'>
  connections: Pick<ConnectionHub, 'onChange'>
  clock: Clock
  locale: Locale
  log: (scope: string) => (e: unknown) => void
  fetch?: typeof fetch
  upstream?: string | undefined
}

export function chatFailure(deps: Pick<ChatDeps, 'log'>): (e: unknown) => void {
  return (e) => {
    deps.log('chat')(e instanceof Error ? e.name : 'error')
  }
}
