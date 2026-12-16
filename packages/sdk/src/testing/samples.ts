import type { DashboardState } from '../dashboard'
import type { Ulid } from '../ids'
import type { Conversation, Message } from '../model'

export function ulid(n: number): Ulid {
  return `01J${String(n).padStart(23, '0')}`
}

export function conversation(n: number, extra: Partial<Conversation> = {}): Conversation {
  return { id: ulid(n), kind: 'session', title: `Title ${String(n)}`, status: 'open', createdAt: 1, updatedAt: 1, ...extra }
}

export function message(n: number, conversationId: Ulid, text = `text ${String(n)}`): Message {
  return {
    id: ulid(n),
    conversationId,
    author: { kind: 'user' },
    blocks: [{ type: 'markdown', text }],
    actions: [],
    notify: false,
    createdAt: n,
  }
}

export const emptyDashboard: DashboardState = { mode: 'desk', mirror: 'text', sessions: [], machines: [], quota: {}, plugins: [], alarms: [], jobs: [] }
