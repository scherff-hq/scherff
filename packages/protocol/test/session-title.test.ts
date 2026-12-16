import { describe, expect, test } from 'bun:test'
import type { SessionInfo } from '../src/index'
import { nextTitle, sessionLead } from '../src/index'

const base = (over: Partial<SessionInfo>): SessionInfo => ({
  tag: 'a',
  provider: 'claude',
  cwd: '/x/demo',
  status: 'idle',
  connected: true,
  lastSeen: 0,
  ...over,
})

describe('sessionLead', () => {
  test('the lead never includes peers, ids, the folder of a named session or the machine', () => {
    const a = base({ tag: 't1', branch: 'main', sessionId: 'aaaa-1' })
    const b = base({ tag: 't2', branch: 'main', sessionId: 'bbbb-2' })
    expect(sessionLead(a, [])).toEqual({ title: 'demo · main', source: 'folder' })
    expect(sessionLead(b, [])).toEqual({ title: 'demo · main', source: 'folder' })
    expect(sessionLead(base({ tag: 't3', cwd: '/y/blog', name: 'fix', branch: 'main' }), [])).toEqual({ title: 'fix', source: 'name' })
  })

  test('a favorite label replaces the folder name in the provisional title', () => {
    const s = base({ cwd: '/x/y/scratch', branch: 'main' })
    expect(sessionLead(s, [{ label: 'sandbox', path: '/x/y/scratch' }]).title).toBe('sandbox · main')
  })

  test('the lead is the name, then the transcript title, then the first prompt', () => {
    const s = base({ name: 'n', transcriptTitle: 't', conversationTitle: 'c' })
    expect(sessionLead(s, [])).toEqual({ title: 'n', source: 'name' })
    expect(sessionLead({ ...s, name: undefined }, [])).toEqual({ title: 't', source: 'transcript' })
    expect(sessionLead({ ...s, name: undefined, transcriptTitle: undefined }, [])).toEqual({ title: 'c', source: 'prompt' })
  })

  test('the title is clipped to the given length', () => {
    const lead = sessionLead(base({ name: 'n'.repeat(300) }), [], 50)
    expect(Array.from(lead.title)).toHaveLength(50)
    expect(lead.title.endsWith('…')).toBe(true)
  })
})

describe('nextTitle', () => {
  test('increments, starts at 2 and skips taken titles', () => {
    expect(nextTitle('sample-title 1', [])).toBe('sample-title 2')
    expect(nextTitle('sample-title', [])).toBe('sample-title 2')
    expect(nextTitle('sample-title 1', ['sample-title 2', 'sample-title 3'])).toBe('sample-title 4')
  })
})
