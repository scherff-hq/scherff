import { afterEach, describe, expect, test } from 'bun:test'
import { inputVerdict, isSubagentEvent } from '../src/index'
import { cleanupDirs, hookEvent as ev, tempTable } from './support/sessions'

afterEach(cleanupDirs)

describe('subagent hooks', () => {
  test('events with an agent id or a subagent transcript never change status or transcript', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'SessionStart', transcript_path: '/p/main.jsonl' }))
    table.applyHook(ev({ hook_event_name: 'Stop', transcript_path: '/p/main.jsonl' }))
    for (const name of ['SubagentStart', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'SubagentStop']) {
      expect(table.applyHook(ev({ hook_event_name: name, transcript_path: '/p/main.jsonl', agent_id: 'a1' }))?.status).toBe('idle')
    }
    table.applyHook(ev({ hook_event_name: 'SessionStart', session_id: 'other', transcript_path: '/p/main/subagents/agent-a1.jsonl' }))
    const s = table.get('t1')
    expect(s?.status).toBe('idle')
    expect(s?.transcriptPath).toBe('/p/main.jsonl')
    expect(s?.sessionId).toBe('sess-1234')
    expect(inputVerdict(s)).toBe('ok')
  })

  test('main events still drive the status while a subagent runs', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'Stop' }))
    table.applyHook(ev({ hook_event_name: 'UserPromptSubmit' }))
    expect(table.get('t1')?.status).toBe('busy')
    table.applyHook(ev({ hook_event_name: 'PostToolUse', agent_id: 'a1' }))
    table.applyHook(ev({ hook_event_name: 'Stop' }))
    expect(table.get('t1')?.status).toBe('idle')
  })

  test('a failed turn leaves the main session idle, a failed subagent does not', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'UserPromptSubmit' }))
    table.applyHook(ev({ hook_event_name: 'StopFailure', agent_id: 'a1' }))
    expect(table.get('t1')?.status).toBe('busy')
    table.applyHook(ev({ hook_event_name: 'StopFailure' }))
    expect(table.get('t1')?.status).toBe('idle')
  })

  test('a turn that hit a usage limit leaves the session busy, any other failure leaves it idle', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'UserPromptSubmit' }))
    table.applyHook(ev({ hook_event_name: 'StopFailure', error: 'rate_limit' }))
    expect(table.get('t1')?.status).toBe('busy')
    for (const error of ['unknown', 'invalid_request']) {
      table.applyHook(ev({ hook_event_name: 'UserPromptSubmit' }))
      table.applyHook(ev({ hook_event_name: 'StopFailure', error }))
      expect(table.get('t1')?.status).toBe('idle')
    }
  })

  test('a rate limit leaves a session on a translated connection idle, other accounts and a full context behave as before', () => {
    const table = tempTable({ translated: (accountId) => accountId === 'keyed' })
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo', account: 'keyed' })
    table.onBridgeHello({ tag: 't2', cwd: '/x/demo', account: 'plain' })
    for (const tag of ['t1', 't2']) {
      table.applyHook(ev({ tag, hook_event_name: 'UserPromptSubmit' }))
      table.applyHook(ev({ tag, hook_event_name: 'StopFailure', error: 'rate_limit', agent_id: 'a1' }))
      expect(table.get(tag)?.status).toBe('busy')
      table.applyHook(ev({ tag, hook_event_name: 'StopFailure', error: 'rate_limit' }))
    }
    expect(table.get('t1')?.status).toBe('idle')
    expect(table.get('t2')?.status).toBe('busy')
  })

  test('a usage limit right after a mid-turn compaction reports an ordinary session as busy', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'UserPromptSubmit' }))
    table.applyHook(ev({ hook_event_name: 'SessionStart', source: 'compact' }))
    expect(table.applyHook(ev({ hook_event_name: 'StopFailure', error: 'rate_limit' }))?.status).toBe('busy')
  })

  test('a usage limit leaves a session that waits for the user waiting', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }))
    expect(table.applyHook(ev({ hook_event_name: 'StopFailure', error: 'rate_limit' }))?.status).toBe('awaiting_answer')
    table.applyHook(ev({ hook_event_name: 'PermissionRequest' }))
    expect(table.applyHook(ev({ hook_event_name: 'StopFailure', error: 'rate_limit' }))?.status).toBe('awaiting_permission')
  })

  test('a subagent event refreshes lastSeen and activeAt and nothing else', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'Stop', transcript_path: '/p/main.jsonl' }))
    const s = table.get('t1')
    if (!s) throw new Error('missing session')
    s.lastSeen = 5
    const before = { ...s }
    table.applyHook(
      ev({ hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'a1', transcript_path: '/p/main/subagents/agent-a1.jsonl', session_id: 'other' }),
    )
    expect(s.lastSeen).toBeGreaterThan(5)
    expect(s.activeAt).toBeGreaterThan(0)
    expect({ ...s, lastSeen: 5, activeAt: undefined }).toEqual({ ...before, activeAt: undefined })
  })

  test('isSubagentEvent recognises both signals and ignores an empty agent id', () => {
    expect(isSubagentEvent(ev({ agent_id: 'a' }))).toBe(true)
    expect(isSubagentEvent(ev({ transcript_path: '/p/m/subagents/agent-1.jsonl' }))).toBe(true)
    expect(isSubagentEvent(ev({ agent_id: '', transcript_path: '/p/m.jsonl' }))).toBe(false)
  })
})

describe('pid-bound events', () => {
  test('a hook with a foreign pid is ignored and the owner pid still works', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x', pid: 100 })
    expect(table.applyHook(ev({ pid: 200, hook_event_name: 'UserPromptSubmit', session_id: 'nested' }))).toBeUndefined()
    expect(table.get('t1')?.status).toBe('idle')
    expect(table.get('t1')?.sessionId).toBeUndefined()
    expect(table.applyHook(ev({ pid: 100, hook_event_name: 'UserPromptSubmit', session_id: 's1' }))?.status).toBe('busy')
    expect(table.get('t1')?.sessionId).toBe('s1')
  })

  test('a hook without a pid is ignored once the bridge reported one', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x', pid: 100 })
    expect(table.applyHook(ev({ hook_event_name: 'Stop' }))).toBeUndefined()
  })

  test('a hello without a pid accepts hooks without one', () => {
    const table = tempTable()
    table.onBridgeHello({ tag: 't1', cwd: '/x' })
    expect(table.applyHook(ev({ hook_event_name: 'Stop' }))).toBeDefined()
  })
})
