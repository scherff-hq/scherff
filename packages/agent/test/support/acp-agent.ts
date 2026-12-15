import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentToHub, HookEvent, MirrorEvent, PermissionRequest, Recap, ResultMessage, SessionInfo } from '@scherff/protocol'
import { spawnChild } from '../../src/acp/spawn'
import type { AgentRuntime } from '../../src/index'
import { fakeAcp, trackSpawns, waitUntil, type FakeAcp, type FakeScript } from './acp'
import { runAgent, type RunningAgent, type RunOptions } from './agent-run'
import { startHubDouble, type HubConnection, type HubDouble } from './hub-double'
import { cleanupDirs, shortDir } from './sessions'

export interface AcpRigOptions {
  provider?: Record<string, unknown>
  extraProviders?: Record<string, unknown>[]
  config?: Record<string, unknown>
  runtime?: AgentRuntime
  rawConfig?: boolean
}

export interface HookSeen {
  hook: HookEvent
  session?: SessionInfo | undefined
  recap?: Recap | undefined
}

export interface AcpRig {
  hub: HubDouble
  cwd: string
  other: string
  conn: HubConnection
  run: RunningAgent
  fake: FakeAcp
  pids: () => number[]
  command(name: string, args: object): Promise<ResultMessage>
  launch(over?: object): Promise<string>
  hooks(name?: string): HookSeen[]
  mirrored(): MirrorEvent[]
  permissions(): PermissionRequest[]
  bridges(): SessionInfo[]
  untilHook(name: string, count?: number): Promise<void>
  restart(): Promise<AcpRig>
}

let requestCounter = 0

export async function withAcp(script: FakeScript, options: AcpRigOptions, body: (rig: AcpRig) => void | Promise<void>): Promise<void> {
  const fake = fakeAcp(script)
  const cwd = shortDir()
  const other = shortDir()
  const spawns = trackSpawns(spawnChild)
  const hub = startHubDouble()
  const provider = { id: 'gemini', label: 'Gemini', cmd: fake.cmd, ...options.provider }
  const runOptions: RunOptions = {
    config: {
      favorites: [
        { label: 'demo', path: cwd },
        { label: 'other', path: other },
      ],
      providers: [provider, ...(options.extraProviders ?? []).map((p) => ({ cmd: fake.cmd, ...p }))],
      acp: { flushMs: 60_000, killMs: 400 },
      ...options.config,
    },
    runtime: { spawn: spawns.spawn, ...options.runtime },
    ...(options.rawConfig === undefined ? {} : { rawConfig: options.rawConfig }),
  }
  let current: RunningAgent = await runAgent(hub, runOptions)
  try {
    const build = async (run: RunningAgent, index: number): Promise<AcpRig> => {
      await waitUntil(() => hub.connections[index]?.of('hello').length === 1)
      const conn = hub.connections[index]
      if (conn === undefined) throw new Error('no hub connection')
      const command = async (name: string, args: object): Promise<ResultMessage> => {
        requestCounter += 1
        const requestId = `r${String(requestCounter)}`
        conn.send({ type: 'command', requestId, name, args })
        await waitUntil(() => conn.of('result').some((m) => m.requestId === requestId))
        const found = conn.of('result').find((m) => m.requestId === requestId)
        if (found === undefined) throw new Error('no result')
        return found
      }
      const events = (): Extract<AgentToHub, { type: 'sessionEvent' }>['event'][] => conn.of('sessionEvent').map((m) => m.event)
      const hooks = (name?: string): HookSeen[] =>
        events().flatMap((e) =>
          e.kind === 'hook' && (name === undefined || e.hook.hook_event_name === name) ? [{ hook: e.hook, session: e.session, recap: e.recap }] : [],
        )
      return {
        hub,
        cwd,
        other,
        conn,
        run,
        fake,
        pids: spawns.pids,
        command,
        launch: async (over = {}) => {
          const before = hooks('SessionStart').length
          const result = await command('launch', { cwd, provider: 'gemini', ...over })
          if (!result.ok) throw new Error(`launch failed: ${JSON.stringify(result.error)}`)
          await waitUntil(() => hooks('SessionStart').length > before)
          const started = hooks('SessionStart').at(-1)
          if (started === undefined) throw new Error('no SessionStart')
          return started.hook.tag
        },
        hooks,
        mirrored: () => conn.of('mirror').flatMap((m) => m.events),
        permissions: () => events().flatMap((e) => (e.kind === 'permission' ? [e.request] : [])),
        bridges: () => events().flatMap((e) => (e.kind === 'bridge' ? [e.session] : [])),
        untilHook: (name, count = 1) => waitUntil(() => hooks(name).length >= count),
        restart: async () => {
          await run.stop()
          current = await runAgent(hub, { ...runOptions, home: run.home })
          return build(current, index + 1)
        },
      }
    }
    await body(await build(current, 0))
  } finally {
    await current.stop()
    hub.stop()
    cleanupDirs()
  }
}

export function inboxFile(home: string, name: string, bytes: string): string {
  mkdirSync(join(home, 'inbox'), { recursive: true })
  const path = join(home, 'inbox', name)
  writeFileSync(path, bytes)
  return path
}
