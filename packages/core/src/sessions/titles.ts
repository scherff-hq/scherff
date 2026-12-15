import type { Conversation, Ulid } from '@scherff/sdk'

export function resumeName(conversation: Conversation | undefined): { name?: string } {
  if (conversation?.titleSource === undefined || conversation.titleSource === 'folder') return {}
  return { name: conversation.title }
}

export function scherffTitle(conversation: Conversation | undefined): string | undefined {
  return conversation?.titleSource === 'name' ? conversation.title : undefined
}

function rootOf(byId: Map<string, Conversation>, start: Conversation): Conversation {
  const seen = new Set<string>()
  let current = start
  while (current.rolledFrom !== undefined && !seen.has(current.id)) {
    seen.add(current.id)
    const parent = byId.get(current.rolledFrom)
    if (parent === undefined) break
    current = parent
  }
  return current
}

export function chainTitle(all: Conversation[], predecessor: Conversation): string {
  const byId = new Map(all.map((c) => [c.id, c]))
  const root = rootOf(byId, predecessor)
  const taken = all.filter((c) => rootOf(byId, c).id === root.id).map((c) => c.title)
  let n = 2
  while (taken.includes(`${root.title} ${String(n)}`)) n++
  return `${root.title} ${String(n)}`
}

export function chainBack(all: Conversation[], id: Ulid): Ulid[] {
  const byId = new Map(all.map((c) => [c.id, c]))
  const chain: Ulid[] = []
  const seen = new Set<string>()
  let current: Ulid | undefined = id
  while (current !== undefined && !seen.has(current)) {
    seen.add(current)
    chain.push(current)
    current = byId.get(current)?.rolledFrom
  }
  return chain
}

export function childrenOf(all: Conversation[], id: Ulid): Conversation[] {
  return all.filter((c) => c.rolledFrom === id).sort((a, b) => b.createdAt - a.createdAt)
}

export function latestLive(all: Conversation[], start: Ulid, isLive: (id: Ulid) => boolean): Ulid | undefined {
  const seen = new Set<string>()
  const visit = (id: Ulid): Ulid | undefined => {
    if (seen.has(id)) return undefined
    seen.add(id)
    if (isLive(id)) return id
    for (const child of childrenOf(all, id)) {
      const found = visit(child.id)
      if (found !== undefined) return found
    }
    return undefined
  }
  return visit(start)
}

export function newestInChain(all: Conversation[], start: Ulid): Conversation | undefined {
  const seen = new Set<string>()
  let newest: Conversation | undefined
  const visit = (id: Ulid): void => {
    if (seen.has(id)) return
    seen.add(id)
    const node = all.find((c) => c.id === id)
    if (node !== undefined && (newest === undefined || node.createdAt > newest.createdAt)) newest = node
    for (const child of childrenOf(all, id)) visit(child.id)
  }
  visit(start)
  return newest
}
