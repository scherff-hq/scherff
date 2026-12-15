import { afterAll, describe, expect, test } from 'bun:test'
import { subagentInstructionText, subagentNotePathFor, type SubagentContext } from '../src/index'
import { inbound, old, rollover, stop } from './support/rollover'
import { cleanupDirs } from './support/sessions'

afterAll(cleanupDirs)

const ctx = (id: string, used: number | undefined, over: Partial<SubagentContext> = {}): SubagentContext => ({
  id,
  description: `task ${id}`,
  used,
  finished: false,
  ...over,
})

function setup(list: { value: SubagentContext[] }) {
  return rollover({ subagentContexts: () => list.value }, [old({ transcriptPath: '/t/sid-old.jsonl' })])
}

const poke = (s: ReturnType<typeof setup>) => s.core.onHook(stop({ agent_id: 'sub-1', hook_event_name: 'PostToolUse' }))

describe('sub-agent rollover', () => {
  test('a sub-agent at the threshold gets one instruction to its parent session', async () => {
    const s = setup({ value: [ctx('a1', 1000)] })
    await poke(s)
    expect(inbound(s)).toEqual([
      ['bridge', 'old', { type: 'inbound', text: subagentInstructionText('a1', 'task a1', 1000, subagentNotePathFor(s.home, 'old', 'a1')) }],
    ])
  })

  test('the text names the agent, its description, the token count and the handoff file', () => {
    const text = subagentInstructionText('a1', 'Sweep loops', 1234, '/h/handoff/old-a1.md')
    expect(text).toContain('a1')
    expect(text).toContain('Sweep loops')
    expect(text).toContain('1234')
    expect(text).toContain('/h/handoff/old-a1.md')
    expect(subagentNotePathFor('/h', 'old', 'a1')).toBe('/h/handoff/old-a1.md')
  })

  test('below the threshold, without usage or without config nothing is sent', async () => {
    const s = setup({ value: [ctx('a1', 999), ctx('a2', undefined)] })
    await poke(s)
    expect(inbound(s).length).toBe(0)
    const bare = rollover({}, [old({ transcriptPath: '/t/sid-old.jsonl' })])
    await poke(bare)
    expect(inbound(bare).length).toBe(0)
  })

  test('a second poll does not repeat the instruction', async () => {
    const s = setup({ value: [ctx('a1', 5000)] })
    await poke(s)
    await poke(s)
    expect(inbound(s).length).toBe(1)
  })

  test('each crossing sub-agent is instructed once', async () => {
    const list = { value: [ctx('a1', 5000)] }
    const s = setup(list)
    await poke(s)
    list.value = [ctx('a1', 5000), ctx('a2', 3000)]
    await poke(s)
    expect(inbound(s).length).toBe(2)
  })

  test('a finished sub-agent clears its state so a reused id is instructed again', async () => {
    const list = { value: [ctx('a1', 5000)] }
    const s = setup(list)
    await poke(s)
    list.value = [ctx('a1', undefined, { finished: true })]
    await poke(s)
    list.value = [ctx('a1', 5000)]
    await poke(s)
    expect(inbound(s).length).toBe(2)
  })

  test('forgetting the session clears its state', async () => {
    const list = { value: [ctx('a1', 5000)] }
    const s = setup(list)
    await poke(s)
    s.core.onBridgeChange({ ...old(), connected: false })
    await poke(s)
    expect(inbound(s).length).toBe(2)
  })

  test('a sub-agent threshold replaces the main one for sub-agents', async () => {
    const list = { value: [ctx('a1', 1500)] }
    const s = rollover({ subagentContexts: () => list.value, rollover: { thresholdTokens: 1000, subagentThresholdTokens: 2000, helloTimeoutMs: 5000 } }, [
      old({ transcriptPath: '/t/sid-old.jsonl' }),
    ])
    await poke(s)
    expect(inbound(s).length).toBe(0)
    list.value = [ctx('a1', 2000)]
    await poke(s)
    expect(inbound(s).length).toBe(1)
  })

  test('the text says to let a nearly finished sub-agent finish', () => {
    expect(subagentInstructionText('a1', 'x', 1, '/p')).toContain('If only a little is left, let it finish without splitting.')
  })

  test('main session hooks do not check sub-agents', async () => {
    const s = setup({ value: [ctx('a1', 5000)] })
    await s.core.onHook(stop({ hook_event_name: 'PostToolUse' }))
    expect(inbound(s).filter((c) => JSON.stringify(c).includes('a1')).length).toBe(0)
  })
})
