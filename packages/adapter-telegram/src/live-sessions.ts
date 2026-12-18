import type { AdapterContext, DashboardState } from '@scherff/sdk'

const live = (state: DashboardState): DashboardState => ({ ...state, sessions: state.sessions.filter((s) => s.offline !== true) })

export function liveSessionsOnly(ctx: AdapterContext): AdapterContext {
  return {
    ...ctx,
    dashboard: async () => live(await ctx.dashboard()),
    subscribe: (since, handler) =>
      ctx.subscribe(since, (event) => handler(event.type === 'dashboard.updated' ? { ...event, state: live(event.state) } : event)),
  }
}
