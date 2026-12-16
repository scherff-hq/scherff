import type { Block, Message } from '@scherff/sdk'

export interface FinishedCall {
  tool: string
  summary: string
  isError: boolean
}

type Status = Extract<Block, { type: 'status' }>

const KEEP_STATES = 300

interface Memory {
  states: Map<string, string>
  last?: FinishedCall
}

export interface ToolMemory {
  remember(message: Message): void
  lastFinished(conversationId: string): FinishedCall | undefined
}

export function createToolMemory(): ToolMemory {
  const memories = new Map<string, Memory>()

  function memoryOf(conversationId: string): Memory {
    const existing = memories.get(conversationId)
    if (existing !== undefined) return existing
    const created: Memory = { states: new Map() }
    memories.set(conversationId, created)
    return created
  }

  function absorb(memory: Memory, block: Status): void {
    for (const call of block.calls) {
      const before = memory.states.get(call.id)
      memory.states.set(call.id, call.state)
      if (call.state !== 'running' && before !== call.state) memory.last = { tool: call.tool, summary: call.summary, isError: call.state === 'error' }
    }
    for (const key of [...memory.states.keys()].slice(0, Math.max(memory.states.size - KEEP_STATES, 0))) memory.states.delete(key)
  }

  return {
    remember(message) {
      for (const block of message.blocks) if (block.type === 'status') absorb(memoryOf(message.conversationId), block)
    },
    lastFinished: (conversationId) => memories.get(conversationId)?.last,
  }
}
