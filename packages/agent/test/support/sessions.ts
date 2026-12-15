import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HookEvent } from '@scherff/protocol'
import { AgentState, SessionTable, type Clock, type SessionTableOptions } from '../../src/index'

const dirs: string[] = []

export function noop(): void {
  return undefined
}

export function tempDir(prefix = 'sh-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

export function shortDir(): string {
  const dir = mkdtempSync('/tmp/sh-')
  dirs.push(dir)
  return dir
}

export function cleanupDirs(): void {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
}

export interface FakeClock extends Clock {
  set(at: number): void
}

export function fakeClock(start = 1_000): FakeClock {
  let at = start
  return {
    now: () => at,
    setTimeout: () => 0,
    clearTimeout: noop,
    set: (value) => {
      at = value
    },
  }
}

export function tempState(): AgentState {
  return new AgentState(join(tempDir(), 'state.json'))
}

export function tempTable(over: Partial<SessionTableOptions> = {}): SessionTable {
  return new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'projects'), ...over })
}

export const hookEvent = (over: Partial<HookEvent> = {}): HookEvent => ({
  tag: 't1',
  hook_event_name: 'SessionStart',
  session_id: 'sess-1234',
  cwd: '/x/demo',
  transcript_path: '/tmp/t.jsonl',
  ...over,
})
