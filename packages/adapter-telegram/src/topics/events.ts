import type { Conversation, CoreEvent, DashboardState } from '@scherff/sdk'
import type { EventHandlers } from '../sync/events'
import type { Topics } from './topics'

export interface TopicEventDeps {
  topics: Topics
  conversations(): Promise<Conversation[]>
  dashboard(): Promise<DashboardState>
}

async function retitleAll(deps: TopicEventDeps, dashboard: DashboardState): Promise<void> {
  for (const conversation of await deps.conversations()) await deps.topics.retitle(conversation, dashboard)
}

async function closed(deps: TopicEventDeps, conversation: Conversation): Promise<void> {
  const successor = (await deps.conversations()).some((entry) => entry.rolledFrom === conversation.id)
  if (successor || conversation.kind === 'plugin') await deps.topics.close(conversation.id)
}

async function reopened(deps: TopicEventDeps, conversation: Conversation): Promise<void> {
  await deps.topics.reopen(conversation.id)
  await deps.topics.retitle(conversation, await deps.dashboard())
}

export function topicEvents(deps: TopicEventDeps): EventHandlers {
  return {
    async event(event: CoreEvent) {
      if (event.type === 'conversation.updated') await deps.topics.retitle(event.conversation, await deps.dashboard())
      else if (event.type === 'conversation.closed') await closed(deps, event.conversation)
      else if (event.type === 'conversation.reopened') await reopened(deps, event.conversation)
      else if (event.type === 'dashboard.updated') await retitleAll(deps, event.state)
    },
    async resync() {
      await retitleAll(deps, await deps.dashboard())
    },
  }
}
