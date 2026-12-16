import type { AdapterKv, Conversation } from '@scherff/sdk'
import type { Folders } from './folders'
import type { Placements } from './placements'
import type { Serial } from './serial'

const HANDLED = 'chained:'
const WALK_LIMIT = 1000

export interface ChainDeps {
  kv: AdapterKv
  folders: Folders
  placements: Placements
  lookup(id: string): Promise<Conversation | undefined>
  serial: Serial
}

export interface Chains {
  onConversation(conversation: Conversation): Promise<boolean>
}

async function rootOf(deps: ChainDeps, predecessor: string): Promise<{ id: string; title?: string }> {
  const seen = new Set<string>()
  let id = predecessor
  let title: string | undefined
  for (let step = 0; step < WALK_LIMIT && !seen.has(id); step++) {
    seen.add(id)
    const found = await deps.lookup(id)
    if (found === undefined) break
    title = found.title
    if (found.rolledFrom === undefined) return { id, title }
    id = found.rolledFrom
  }
  return title === undefined ? { id } : { id, title }
}

export function createChains(deps: ChainDeps): Chains {
  async function join(conversation: Conversation, predecessor: string): Promise<boolean> {
    const root = await rootOf(deps, predecessor)
    const folders = await deps.folders.list()
    const placed = (await deps.placements.all()).find((p) => p.conversationId === predecessor)
    const host = folders.find((folder) => folder.id === placed?.folderId && folder.chainRoot !== undefined)
    let target = (folders.find((folder) => folder.chainRoot === root.id) ?? host)?.id
    if (target === undefined) {
      const created = await deps.folders.create(root.title ?? conversation.title, placed?.folderId ?? null, root.id)
      if (created === undefined) return false
      target = created.id
      await deps.placements.place(predecessor, target, 0)
    }
    await deps.placements.place(conversation.id, target, await deps.placements.top(target))
    return true
  }

  return {
    onConversation(conversation) {
      const predecessor = conversation.rolledFrom
      if (predecessor === undefined) return Promise.resolve(false)
      return deps.serial(async () => {
        if ((await deps.kv.get(`${HANDLED}${conversation.id}`)) !== undefined) return false
        const done = await join(conversation, predecessor)
        if (done) await deps.kv.put(`${HANDLED}${conversation.id}`, true)
        return done
      })
    },
  }
}
