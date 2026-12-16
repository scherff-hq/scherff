import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { HookEvent } from '@scherff/protocol'
import { SessionTable, inputVerdict } from '../src/index'
import { cleanupDirs, hookEvent as ev, tempDir, tempState, tempTable } from './support/sessions'

afterEach(cleanupDirs)

describe('session table', () => {
  test('every registered session carries the claude provider', () => {
    const table = tempTable()
    expect(table.onBridgeHello({ tag: 't', cwd: '/x', pid: 1, account: 'default' }).provider).toBe('claude')
  })

  test('bridge hello stores the pane and clears it when a reconnect omits it', () => {
    const table = tempTable()
    expect(table.onBridgeHello({ tag: 't', cwd: '/x', pid: 1, account: 'default', pane: '%7' }).pane).toBe('%7')
    expect(table.onBridgeHello({ tag: 't', cwd: '/x', pid: 1, account: 'default' }).pane).toBeUndefined()
  })

  test('status follows the hook events', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    const cases: [Partial<HookEvent>, string][] = [
      [{ hook_event_name: 'SessionStart' }, 'idle'],
      [{ hook_event_name: 'UserPromptSubmit' }, 'busy'],
      [{ hook_event_name: 'PermissionRequest' }, 'awaiting_permission'],
      [{ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }, 'awaiting_answer'],
      [{ hook_event_name: 'PostToolUse' }, 'busy'],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'computer-use' } }, 'awaiting_answer'],
      [{ hook_event_name: 'PostToolUse', tool_name: 'Skill', tool_input: { skill: 'computer-use' } }, 'busy'],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'anthropic-skills:computer-use' } }, 'awaiting_answer'],
      [{ hook_event_name: 'PostToolUse' }, 'busy'],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'commit' } }, 'busy'],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Skill' }, 'busy'],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Bash' }, 'busy'],
      [{ hook_event_name: 'Notification' }, 'busy'],
      [{ hook_event_name: 'SubagentStop' }, 'busy'],
      [{ hook_event_name: 'Stop' }, 'idle'],
      [{ hook_event_name: 'Mystery' }, 'idle'],
      [{ hook_event_name: 'SessionEnd' }, 'ended'],
    ]
    for (const [over, status] of cases) {
      if (over.hook_event_name === 'Notification' || over.hook_event_name === 'SubagentStop') table.markBusy('t1')
      expect(table.applyHook(ev(over))?.status).toBe(status as never)
    }
    const s = table.get('t1')
    expect(s?.sessionId).toBe('sess-1234')
    expect(s?.transcriptPath).toBe('/tmp/t.jsonl')
  })

  test('a new session id in the same pane forgets name and both titles', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo', name: 'launch name' })
    table.applyHook(ev({ session_id: 'sess-1' }))
    const s = table.get('t1')
    if (s === undefined) throw new Error('no session')
    s.conversationTitle = 'first prompt'
    s.transcriptTitle = 'ai title'
    table.applyHook(ev({ session_id: 'sess-1', hook_event_name: 'Stop' }))
    expect([s.name, s.conversationTitle, s.transcriptTitle]).toEqual(['launch name', 'first prompt', 'ai title'])
    table.applyHook(ev({ session_id: 'sess-2' }))
    expect(s.sessionId).toBe('sess-2')
    expect([s.name, s.conversationTitle, s.transcriptTitle]).toEqual([undefined, undefined, undefined])
  })

  test('a hook for an unknown tag is ignored', () => {
    const table = tempTable()
    expect(table.applyHook(ev({ tag: 'nope' }))).toBeUndefined()
    expect(table.list()).toEqual([])
  })

  test('inputVerdict maps every status', () => {
    const s = (status: 'idle' | 'busy' | 'awaiting_permission' | 'awaiting_answer' | 'ended') => ({ tag: 'a', cwd: '/', status, connected: true, lastSeen: 0 })
    expect(inputVerdict(s('idle'))).toBe('ok')
    expect(inputVerdict(s('busy'))).toBe('busy')
    expect(inputVerdict(s('awaiting_permission'))).toBe('awaiting')
    expect(inputVerdict(s('awaiting_answer'))).toBe('awaiting')
    expect(inputVerdict(s('ended'))).toBe('ended')
    expect(inputVerdict(undefined)).toBe('ended')
  })

  test('bridge gone marks the session ended', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.onBridgeGone('t1')
    expect(table.get('t1')?.status).toBe('ended')
    expect(table.get('t1')?.connected).toBe(false)
  })

  test('a hello after the bridge went away revives an ended session', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.onBridgeGone('t1')
    const again = table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    expect(again.status).toBe('idle')
    expect(again.connected).toBe(true)
  })

  test('bySessionId prefers a connected session', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 'old', cwd: '/x/demo' })
    table.applyHook(ev({ tag: 'old', session_id: 'sess-a' }))
    table.onBridgeGone('old')
    table.onBridgeHello({ tag: 'new', cwd: '/x/demo' })
    table.applyHook(ev({ tag: 'new', session_id: 'sess-a' }))
    expect(table.bySessionId('sess-a')?.tag).toBe('new')
    table.onBridgeGone('new')
    expect(table.bySessionId('sess-a')).toBeDefined()
    expect(table.bySessionId('zzz')).toBeUndefined()
  })

  test('SessionStart overwrites the session id and stores the new mapping', () => {
    const state = tempState()
    const table = new SessionTable({ state, projectsDir: join(tempDir(), 'p') })
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ session_id: 'A', transcript_path: '/a.jsonl' }))
    const s = table.applyHook(ev({ session_id: 'B', transcript_path: '/b.jsonl' }))
    expect(s?.sessionId).toBe('B')
    expect(s?.transcriptPath).toBe('/b.jsonl')
    expect(table.bySessionId('B')?.tag).toBe('t1')
    expect(table.bySessionId('A')).toBeUndefined()
    expect(state.load().tags).toEqual({ t1: 'B' })
    expect(state.load().cwds).toEqual({ A: '/x/demo', B: '/x/demo' })
  })

  test('the first transcript path sticks until a SessionStart brings a new one', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'UserPromptSubmit', transcript_path: '/a.jsonl' }))
    table.applyHook(ev({ hook_event_name: 'Stop', transcript_path: '/other.jsonl' }))
    expect(table.get('t1')?.transcriptPath).toBe('/a.jsonl')
  })

  test('stored cwd follows a hello from another folder', () => {
    const state = tempState()
    const table = new SessionTable({ state, projectsDir: join(tempDir(), 'p') })
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ session_id: 'S' }))
    table.onBridgeHello({ tag: 't1', cwd: '/y/blog' })
    expect(state.load().cwds).toEqual({ S: '/y/blog' })
    expect(table.storedCwds()).toEqual(['/y/blog'])
    expect(table.storedSession('S')).toEqual({ cwd: '/y/blog' })
    expect(table.storedSession('nope')).toBeUndefined()
  })
})

describe('tag persistence', () => {
  test('a known tag restores its session and SessionEnd prunes it', () => {
    const state = tempState()
    const projectsDir = join(tempDir(), 'p')
    const table = new SessionTable({ state, projectsDir })
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ tag: 't1', session_id: 'sess-a' }))
    expect(state.load().tags).toEqual({ t1: 'sess-a' })
    const second = new SessionTable({ state, projectsDir })
    expect(second.onBridgeHello({ tag: 't1', cwd: '/x/demo' }).sessionId).toBe('sess-a')
    second.applyHook(ev({ tag: 't1', session_id: 'sess-a', hook_event_name: 'SessionEnd' }))
    expect(state.load().tags).toEqual({})
    expect(new SessionTable({ state, projectsDir }).onBridgeHello({ tag: 't1', cwd: '/x/demo' }).sessionId).toBeUndefined()
  })

  test('an unknown tag starts fresh', () => {
    expect(tempTable().onBridgeHello({ tag: 'zz', cwd: '/x/demo' }).sessionId).toBeUndefined()
  })

  test('a launch hint supplies the session id, name and account of a new session', () => {
    const table = tempTable({ hint: (tag) => (tag === 'h' ? { sessionId: 'resumed', name: 'work', account: 'a2' } : undefined) })
    const s = table.onBridgeHello({ tag: 'h', cwd: '/x' })
    expect(s).toMatchObject({ sessionId: 'resumed', name: 'work', account: 'a2' })
    expect(table.bySessionId('resumed')?.tag).toBe('h')
  })
})

describe('account tracking', () => {
  test('a hello without an account means the default account', () => {
    const table = tempTable()
    expect(table.onBridgeHello({ tag: 'a', cwd: '/x' }).account).toBe('default')
    expect(table.onBridgeHello({ tag: 'b', cwd: '/x', account: 'h2' }).account).toBe('h2')
  })

  test('a guessed account never overrides the stored one', () => {
    const state = tempState()
    const projectsDir = join(tempDir(), 'p')
    const first = new SessionTable({ state, projectsDir })
    first.onBridgeHello({ tag: 't1', cwd: '/x', account: 'h2' })
    first.applyHook(ev({ session_id: 'S' }))
    expect(state.accountForSession('S')).toBe('h2')
    const second = new SessionTable({ state, projectsDir })
    expect(second.onBridgeHello({ tag: 't1', cwd: '/x' }).account).toBe('h2')
    const third = new SessionTable({ state, projectsDir })
    expect(third.onBridgeHello({ tag: 't1', cwd: '/x', account: 'h3' }).account).toBe('h3')
    expect(state.accountForSession('S')).toBe('h3')
  })

  test('a session learned from a hook records its explicit account', () => {
    const state = tempState()
    const table = new SessionTable({ state, projectsDir: join(tempDir(), 'p') })
    table.onBridgeHello({ tag: 't1', cwd: '/x', account: 'h2' })
    table.applyHook(ev({ session_id: 'S1' }))
    expect(state.accountForSession('S1')).toBe('h2')
  })
})
