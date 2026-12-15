import type { PluginDashboardButton, PluginHooks, PluginSessionRequest, PluginSessionStarted, Ulid } from '@scherff/sdk'
import type { Records } from '../bus/records'
import type { Links } from '../links/links'
import type { Store } from '../store/store'
import type { PluginActions } from './actions'

export type PluginHooksStore = Map<string, PluginHooks>

export interface PluginDashboard {
  setPluginButtons(plugin: string, buttons: PluginDashboardButton[]): void
}

export interface PluginServices {
  records: Records
  store: Store
  links: Links
  controlConversation(): Promise<Ulid>
  dashboard: PluginDashboard
  actions: PluginActions
  hooks: PluginHooksStore
  startSession(plugin: string, request: PluginSessionRequest): Promise<PluginSessionStarted>
}
