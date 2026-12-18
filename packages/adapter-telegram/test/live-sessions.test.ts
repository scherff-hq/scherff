import { expect, test } from 'bun:test'
import type { AdapterContext, CoreEvent, DashboardState } from '@scherff/sdk'
import { liveSessionsOnly } from '../src/live-sessions'

const entry = (id: string, offline?: true) => ({ conversationId: id, ...(offline === undefined ? {} : { offline }) })
const state = { sessions: [entry('a'), entry('b', true)] } as unknown as DashboardState

test('telegram sees only sessions whose machine is on, in the dashboard and in its updates', async () => {
  const seen: CoreEvent[] = []
  const ctx = liveSessionsOnly({
    locale: 'en',
    dashboard: () => Promise.resolve(state),
    subscribe: (_since: number, handler: (event: CoreEvent) => void) => {
      handler({ type: 'dashboard.updated', state } as unknown as CoreEvent)
      handler({ type: 'other' } as unknown as CoreEvent)
      return () => undefined
    },
  } as unknown as AdapterContext)
  expect((await ctx.dashboard()).sessions.map((s) => s.conversationId)).toEqual(['a'])
  ctx.subscribe(0, (event) => {
    seen.push(event)
  })
  const [updated, other] = seen
  expect(updated?.type === 'dashboard.updated' ? updated.state.sessions.map((s) => s.conversationId) : []).toEqual(['a'])
  expect(other).toEqual({ type: 'other' } as unknown as CoreEvent)
  expect(ctx.locale).toBe('en')
})
