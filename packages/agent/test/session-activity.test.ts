import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { ACTIVITY_WRITE_MS, SessionTable } from '../src/index'
import { cleanupDirs, fakeClock, hookEvent as ev, tempDir, tempState } from './support/sessions'

afterEach(cleanupDirs)

function setup() {
  const state = tempState()
  const projectsDir = join(tempDir(), 'p')
  const clock = fakeClock(1)
  const make = () => new SessionTable({ state, projectsDir, clock })
  return { state, clock, make }
}

describe('session activity clock', () => {
  test('a hook sets activeAt', () => {
    const { clock, make } = setup()
    const table = make()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    expect(table.get('t1')?.activeAt).toBeUndefined()
    clock.set(5_000_000)
    table.applyHook(ev({ hook_event_name: 'UserPromptSubmit' }))
    expect(table.get('t1')?.activeAt).toBe(5_000_000)
  })

  test('markBusy sets activeAt', () => {
    const { clock, make } = setup()
    const table = make()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    clock.set(6_000_000)
    table.markBusy('t1')
    expect(table.get('t1')?.activeAt).toBe(6_000_000)
  })

  test('markIdle only moves a busy session', () => {
    const { make } = setup()
    const table = make()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.markIdle('t1')
    expect(table.get('t1')?.activeAt).toBeUndefined()
    table.markBusy('t1')
    table.markIdle('t1')
    expect(table.get('t1')?.status).toBe('idle')
  })

  test('a reconnect hello does not change activeAt', () => {
    const { clock, make } = setup()
    const table = make()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    clock.set(5_000_000)
    table.applyHook(ev({ hook_event_name: 'Stop' }))
    clock.set(9_000_000)
    const again = table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    expect(again.activeAt).toBe(5_000_000)
    expect(again.lastSeen).toBe(9_000_000)
  })

  test('a new table over the same state restores activeAt on hello', () => {
    const { clock, make } = setup()
    const a = make()
    a.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    clock.set(5_000_000)
    a.applyHook(ev({ hook_event_name: 'Stop' }))
    clock.set(9_000_000)
    const b = make()
    expect(b.onBridgeHello({ tag: 't1', cwd: '/x/demo' }).activeAt).toBe(5_000_000)
    expect(b.onBridgeHello({ tag: 'other', cwd: '/x/demo' }).activeAt).toBeUndefined()
  })

  test('a resumed session start does not count as activity after a restart', () => {
    const { state, clock, make } = setup()
    const a = make()
    a.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    clock.set(5_000_000)
    a.applyHook(ev({ hook_event_name: 'Stop' }))
    clock.set(9_000_000)
    const b = make()
    b.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    b.applyHook(ev({ hook_event_name: 'SessionStart', source: 'resume' }))
    expect(b.get('t1')?.activeAt).toBe(5_000_000)
    expect(state.getActivity('t1')).toBe(5_000_000)
  })

  test('stored activity is pruned when the session ends', () => {
    const { state, make } = setup()
    const table = make()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    table.applyHook(ev({ hook_event_name: 'Stop' }))
    expect(state.getActivity('t1')).toBeDefined()
    table.applyHook(ev({ hook_event_name: 'SessionEnd' }))
    expect(state.getActivity('t1')).toBeUndefined()
  })

  test('state writes are throttled to one per minute per tag', () => {
    const { state, clock, make } = setup()
    const writes: number[] = []
    const original = state.setActivity.bind(state)
    state.setActivity = (tag, at) => {
      writes.push(at)
      original(tag, at)
    }
    const table = make()
    table.onBridgeHello({ tag: 't1', cwd: '/x/demo' })
    clock.set(1_000_000)
    table.applyHook(ev({ hook_event_name: 'PostToolUse' }))
    clock.set(1_010_000)
    table.applyHook(ev({ hook_event_name: 'PostToolUse' }))
    expect(writes).toEqual([1_000_000])
    expect(table.get('t1')?.activeAt).toBe(1_010_000)
    clock.set(1_071_000)
    table.applyHook(ev({ hook_event_name: 'PostToolUse' }))
    expect(writes).toEqual([1_000_000, 1_071_000])
    expect(ACTIVITY_WRITE_MS).toBe(60_000)
  })
})
