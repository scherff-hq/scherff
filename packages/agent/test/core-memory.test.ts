import { afterAll, describe, expect, test } from 'bun:test'
import type { MemoryStatus } from '@scherff/protocol'
import type { MemoryService } from '../src/index'
import { command, errorOf, first, setup, tick } from './support/core'
import { fakeAcp, old, stop, acpCalls } from './support/rollover'
import { cleanupDirs } from './support/sessions'
import type { CoreSetup } from './support/core'

afterAll(cleanupDirs)

const NOTE = 'note about the conflict'

const STATUS: MemoryStatus = {
  state: 'synced',
  folder: '/x/.claude',
  conflictPaths: [],
  secretPaths: [],
  missingShared: [],
  blockedPaths: [],
  blockers: [],
  skillBlockers: [],
}

interface FakeMemory {
  service: MemoryService
  starts: number
  turns: number
}

function fakeMemory(note: string | undefined): FakeMemory {
  const fake: FakeMemory = { starts: 0, turns: 0, service: undefined as unknown as MemoryService }
  fake.service = {
    sessionStart: () => {
      fake.starts += 1
      return note
    },
    turnEnded: () => {
      fake.turns += 1
    },
    status: () => STATUS,
    accountsChanged: () => undefined,
  } as unknown as MemoryService
  return fake
}

const start = (tag: string) => ({ tag, hook_event_name: 'SessionStart', session_id: `sid-${tag}`, cwd: '/x/demo' }) as const

describe('memory in the agent core', () => {
  test('a claude session start in conflict gets the note as additional context', async () => {
    const memory = fakeMemory(NOTE)
    const s = setup({ memory: memory.service }, (f) => {
      f.sessions = [old()]
    })
    const out = await s.core.onHook(start('old'))
    expect(out).toMatchObject({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: NOTE } })
    expect(memory.starts).toBe(1)
  })

  test('a session start without a conflict adds nothing', async () => {
    const memory = fakeMemory(undefined)
    const s = setup({ memory: memory.service }, (f) => {
      f.sessions = [old()]
    })
    expect(await s.core.onHook(start('old'))).not.toHaveProperty('hookSpecificOutput')
  })

  test('a gemini session start in conflict gets the note once as a message', async () => {
    const memory = fakeMemory(NOTE)
    const holder = {} as { s: CoreSetup }
    const s = setup({ memory: memory.service, acp: fakeAcp(() => holder.s, ['g1']) }, (f) => {
      f.sessions = [old({ tag: 'g1', provider: 'gemini' })]
    })
    holder.s = s
    const out = await s.core.onHook(start('g1'))
    expect(out).not.toHaveProperty('hookSpecificOutput')
    await s.core.onHook(start('g1'))
    expect(acpCalls(s, 'acp.inbound')).toEqual([['acp.inbound', 'g1', NOTE]])
  })

  test('a stop from claude or gemini tells memory the turn ended', async () => {
    const memory = fakeMemory(undefined)
    const holder = {} as { s: CoreSetup }
    const s = setup({ memory: memory.service, acp: fakeAcp(() => holder.s, ['g1']) }, (f) => {
      f.sessions = [old(), old({ tag: 'g1', provider: 'gemini', sessionId: 'sid-g1' })]
    })
    holder.s = s
    await s.core.onHook(stop())
    await s.core.onHook(stop({ tag: 'g1', session_id: 'sid-g1' }))
    expect(memory.turns).toBe(2)
  })

  test('the memory status is sent after hello', async () => {
    const memory = fakeMemory(undefined)
    const s = setup({ memory: memory.service })
    s.core.announce()
    await tick()
    expect(first(s.received, 'memoryStatus').status).toEqual(STATUS)
  })

  test('memoryMoveLink without memory fails with memory_not_configured', async () => {
    const s = setup()
    const result = await command(s, 'memoryMoveLink', { provider: 'claude', accountId: 'a1', entry: 'skills' })
    expect(errorOf(result).code).toBe('memory_not_configured')
  })
})
