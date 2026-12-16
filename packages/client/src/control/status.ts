import { ui } from '../i18n/ui'
import type { WebKey } from '../i18n/keys'

const STATUS: Record<string, WebKey> = {
  idle: 'control.status_idle',
  busy: 'control.status_busy',
  awaiting_permission: 'control.status_awaiting_permission',
  awaiting_answer: 'control.status_awaiting_answer',
  ended: 'control.status_ended',
}

export function statusLabel(status: string): string {
  const key = STATUS[status]
  return key === undefined ? status : ui(key)
}
