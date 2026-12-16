import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AcpChild, SpawnChild } from '../../src/acp/types'

export interface RpcFailure {
  code: number
  message: string
  data?: unknown
}

export interface NotifyStep {
  notify: { method: string; params?: unknown }
  delayMs?: number
}

export interface RequestStep {
  request: { method: string; params?: unknown }
  delayMs?: number
}

export interface RawStep {
  raw: string
  delayMs?: number
}

export type FakeStep = NotifyStep | RequestStep | RawStep

export interface FakeReply {
  result?: unknown
  error?: RpcFailure
  delayMs?: number
  before?: FakeStep[]
  after?: FakeStep[]
  hang?: boolean
  cancelResult?: unknown
  silent?: boolean
  exit?: number
}

export interface FakeScript {
  startupDelayMs?: number
  stderr?: string[]
  stderrFlood?: number
  junkLines?: string[]
  crlf?: boolean
  splitChars?: number
  splitDelayMs?: number
  ignoreSigterm?: boolean
  exitAfterMessages?: number
  exitCode?: number
  methods?: Record<string, FakeReply | FakeReply[]>
}

export interface FakeLogEntry {
  kind: string
  id?: number | string
  method?: string
  params?: unknown
  result?: unknown
  error?: unknown
  pid?: number
}

export interface FakeAcp {
  cmd: string[]
  dir: string
  log: () => FakeLogEntry[]
  requests: (method?: string) => FakeLogEntry[]
  notifications: (method?: string) => FakeLogEntry[]
}

const FAKE_PATH = join(import.meta.dir, 'fake-acp.ts')
const dirs: string[] = []

export function fakeAcp(script: FakeScript = {}): FakeAcp {
  const dir = mkdtempSync(join(tmpdir(), 'sh-acp-'))
  dirs.push(dir)
  const scriptFile = join(dir, 'script.json')
  const logFile = join(dir, 'log.jsonl')
  writeFileSync(scriptFile, JSON.stringify({ ...script, logFile }))
  writeFileSync(logFile, '')
  const log = () =>
    readFileSync(logFile, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as FakeLogEntry)
  const of = (kind: string) => (method?: string) => log().filter((entry) => entry.kind === kind && (method === undefined || entry.method === method))
  return { cmd: [process.execPath, FAKE_PATH, scriptFile], dir, log, requests: of('request'), notifications: of('notification') }
}

export const chunkUpdate = (text: string, kind = 'agent_message_chunk'): FakeStep => ({
  notify: {
    method: 'session/update',
    params: { sessionId: 'fake-session-1', update: { sessionUpdate: kind, content: { type: 'text', text } } },
  },
})

export const thoughtUpdate = (text: string): FakeStep => chunkUpdate(text, 'agent_thought_chunk')

export const usageUpdate = (used: number, size: number): FakeStep => ({
  notify: { method: 'session/update', params: { sessionId: 'fake-session-1', update: { sessionUpdate: 'usage_update', used, size } } },
})

export const permissionRequest = (optionKinds: string[] = ['allow_once', 'reject_once']): FakeStep => ({
  request: {
    method: 'session/request_permission',
    params: {
      sessionId: 'fake-session-1',
      toolCall: { toolCallId: 'call-1', title: 'Run ls', kind: 'execute', status: 'pending' },
      options: optionKinds.map((kind) => ({ optionId: kind, name: kind, kind })),
    },
  },
})

export const authRequired: FakeReply = { error: { code: -32000, message: 'Authentication required.' } }

export const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export const waitUntil = async (check: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not met in time')
    await Bun.sleep(10)
  }
}

export interface TrackedSpawn {
  spawn: SpawnChild
  pids: () => number[]
}

export function trackedSpawn(real: SpawnChild): TrackedSpawn {
  const pids: number[] = []
  const spawn: SpawnChild = (cmd, options) => {
    const child: AcpChild = real(cmd, options)
    pids.push(child.pid)
    return child
  }
  return { spawn, pids: () => pids }
}

const tracked: TrackedSpawn[] = []

export function trackSpawns(real: SpawnChild): TrackedSpawn {
  const t = trackedSpawn(real)
  tracked.push(t)
  return t
}

function cleanupAcp(): void {
  const pids = tracked.splice(0).flatMap((t) => t.pids())
  const leaked = pids.filter(pidAlive)
  for (const pid of leaked) process.kill(pid, 'SIGKILL')
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  if (leaked.length > 0) throw new Error(`orphan acp child processes: ${leaked.join(',')}`)
}

;((globalThis as Record<symbol, Set<() => void> | undefined>)[Symbol.for('scherff.afterEachCleanups')] ??= new Set()).add(cleanupAcp)
