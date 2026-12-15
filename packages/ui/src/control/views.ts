import type { WebKey } from '@scherff/client'

export type View = 'cards' | 'feed' | 'devices' | 'quota' | 'sessions' | 'alarms' | 'notifications' | 'memory' | 'settings' | 'hidden'

export const VIEW_TITLES: Record<Exclude<View, 'cards'>, WebKey> = {
  feed: 'control.messages',
  devices: 'devices.heading',
  quota: 'control.quota_heading',
  sessions: 'control.sessions',
  alarms: 'control.alarms',
  notifications: 'notify.title',
  memory: 'memory.title',
  settings: 'control.settings',
  hidden: 'control.hidden_groups',
}
