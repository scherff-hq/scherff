import { describe, expect, test } from 'bun:test'
import { AgentState, SessionTable } from '../src/index'
import { hookEvent, tempDir } from './support/sessions'
import { join } from 'node:path'

function persisted(): { path: string; open: () => AgentState } {
  const path = join(tempDir(), 'state.json')
  return { path, open: () => new AgentState(path) }
}

describe('the account reaches the session table', () => {
  test('a hello without an account keeps the stored account of a known conversation', () => {
    const { open } = persisted()
    const state = open()
    state.setAccountForSession('sess-k', 'h2', 1)
    const table = new SessionTable({ state, projectsDir: join(tempDir(), 'p') })
    const s = table.onBridgeHello({ tag: 'tagK', cwd: '/x' })
    table.applyHook(hookEvent({ tag: 'tagK', session_id: 'sess-k', cwd: '/x' }))
    expect(s.account).toBe('h2')
    expect(open().accountForSession('sess-k')).toBe('h2')
    const hinted = new SessionTable({ state, projectsDir: join(tempDir(), 'p'), hint: () => ({ sessionId: 'sess-k' }) })
    expect(hinted.onBridgeHello({ tag: 'tagL', cwd: '/x' }).account).toBe('h2')
    expect(open().accountForSession('sess-k')).toBe('h2')
  })

  test('the session account is recorded from hello, hint or default and survives saves', () => {
    const { open } = persisted()
    const state = open()
    state.setLastAccount('mac', 'h2')
    const hints = new Map([['tagB', { sessionId: 'sess-b', account: 's3' }]])
    const table = new SessionTable({ state, projectsDir: join(tempDir(), 'p'), hint: (tag) => hints.get(tag) })
    table.onBridgeHello({ tag: 'tagA', cwd: '/x', account: 'h2' })
    table.applyHook(hookEvent({ tag: 'tagA', session_id: 'sess-a', cwd: '/x' }))
    table.onBridgeHello({ tag: 'tagB', cwd: '/x' })
    table.onBridgeHello({ tag: 'tagC', cwd: '/x' })
    table.applyHook(hookEvent({ tag: 'tagC', session_id: 'sess-c', cwd: '/x' }))
    state.setActivity('tagA', 5)
    const reread = open()
    expect(reread.accountForSession('sess-a')).toBe('h2')
    expect(reread.accountForSession('sess-b')).toBe('s3')
    expect(reread.accountForSession('sess-c')).toBe('default')
    expect(reread.lastAccount('mac')).toBe('h2')
  })
})
