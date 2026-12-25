import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentToBridge, HookEvent, SessionInfo } from '@scherff/protocol'
import type { AgentAcp, AgentCoreDeps } from '../../src/index'
import { notePathFor } from '../../src/index'
import { session, setup, tick, type CoreSetup } from './core'
import { shortDir } from './sessions'

export const cfg = { thresholdTokens: 1000, helloTimeoutMs: 5000 }

export const old = (over: Partial<SessionInfo> = {}): SessionInfo => session({ tag: 'old', sessionId: 'sid-old', pane: '%3', contextUsed: 2000, ...over })

export interface Rollover extends CoreSetup {
  home: string
}

export function rollover(over: Partial<AgentCoreDeps> = {}, sessions: SessionInfo[] = [old()], configure: (s: CoreSetup) => void = () => undefined): Rollover {
  const home = shortDir()
  mkdirSync(join(home, 'handoff'))
  const s = setup({ rollover: cfg, scherffHome: home, ...over }, (f) => {
    f.sessions = sessions
    f.newTag = 'new'
    f.closeOk = true
  })
  configure(s)
  return { ...s, home }
}

export function withoutRollover(): Rollover {
  const home = shortDir()
  mkdirSync(join(home, 'handoff'))
  const s = setup({ scherffHome: home }, (f) => {
    f.sessions = [old()]
    f.newTag = 'new'
  })
  return { ...s, home }
}

export const stop = (over: Partial<HookEvent> = {}): HookEvent => ({ tag: 'old', hook_event_name: 'Stop', session_id: 'sid-old', cwd: '/x/demo', ...over })

export const inbound = (s: CoreSetup, tag?: string) =>
  s.fakes.calls.filter((c) => c[0] === 'bridge' && (tag === undefined || c[1] === tag) && (c[2] as AgentToBridge).type === 'inbound')

export async function waitPolls(s: CoreSetup, times: number): Promise<void> {
  for (let i = 0; i < times; i++) {
    await tick()
    s.clock.advance(500)
  }
  await tick()
}

export function writeNoteFor(home: string, tag: string, text: string): string {
  const path = notePathFor(home, tag)
  writeFileSync(path, text)
  return path
}

export const writeNote = (home: string, text: string): string => writeNoteFor(home, 'old', text)

export function fakeAcp(s: () => CoreSetup, owned: string[]): AgentAcp {
  const calls = (...c: unknown[]) => s().fakes.calls.push(c)
  return {
    providers: () => [],
    has: (provider) => provider === 'gemini',
    owns: (tag) => owned.includes(tag),
    start: (provider, cwd, name, accountId, model) => {
      calls('acp.start', provider, cwd, name, accountId, ...(model === undefined ? [] : [model]))
      return Promise.resolve('gnew')
    },
    resume: () => Promise.resolve(),
    switchAccount: () => Promise.resolve(),
    setModel: () => Promise.resolve(),
    modelOf: (tag) => s().fakes.sessions.find((x) => x.tag === tag)?.model,
    inbound: (tag, text) => calls('acp.inbound', tag, text),
    verdict: () => undefined,
    end: (tag) => {
      calls('acp.end', tag)
      return Promise.resolve(true)
    },
    past: () => [],
  }
}

export function withAcp(sessions: SessionInfo[], owned: string[] = []): Rollover {
  const holder: { s?: Rollover } = {}
  const s = rollover({ acp: fakeAcp(() => holder.s as CoreSetup, owned) }, sessions)
  holder.s = s
  return s
}

export const acpCalls = (s: CoreSetup, name: string) => s.fakes.calls.filter((c) => c[0] === name)

export const gold = (over: Partial<SessionInfo> = {}): SessionInfo => old({ tag: 'gold', provider: 'gemini', account: 'ae1', ...over })
export const gnew = (): SessionInfo => old({ tag: 'gnew', provider: 'gemini', name: 'demo 2', contextUsed: undefined })
