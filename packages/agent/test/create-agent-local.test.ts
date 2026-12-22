import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { loadAgentConfig, type AwakeProcess } from '../src/index'
import { append, assistantLine, bridge, getSessions, hookBody, postHook, runAgent, transcriptFile, type RunningAgent } from './support/agent-run'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, tempDir } from './support/sessions'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  cleanupDirs()
})

function hub(): HubDouble {
  const double = startHubDouble()
  cleanups.push(() => {
    double.stop()
  })
  return double
}

async function running(h: HubDouble, options: Parameters<typeof runAgent>[1] = {}): Promise<RunningAgent> {
  const run = await runAgent(h, options)
  cleanups.push(() => run.stop())
  return run
}

describe('transcript tails', () => {
  test('a Stop hook flushes the events the tail has not polled yet before the hook is forwarded', async () => {
    const h = hub()
    const { home, projectsDir } = await running(h)
    const path = transcriptFile(projectsDir, 'sid-a')
    await bridge(home, 'tag-a')
    await postHook(home, hookBody('tag-a', { hook_event_name: 'SessionStart', transcript_path: path }))
    append(path, assistantLine('final answer'))
    await postHook(home, hookBody('tag-a', { hook_event_name: 'Stop', transcript_path: path }))
    await waitFor(
      () => h.connections[0]?.received.some((m) => m.type === 'sessionEvent' && m.event.kind === 'hook' && m.event.hook.hook_event_name === 'Stop') === true,
    )
    const types = h.connections[0]?.received.map((m) => (m.type === 'sessionEvent' ? m.event.kind : m.type)) ?? []
    expect(types.indexOf('mirror')).toBeGreaterThan(-1)
    expect(types.indexOf('mirror')).toBeLessThan(types.lastIndexOf('hook'))
    expect(h.connections[0]?.of('mirror').flatMap((m) => m.events)).toEqual([{ kind: 'text', text: 'final answer' }])
  })

  test('a usage limit in a subagent transcript reaches the hub as a limit event, other subagent lines do not', async () => {
    const h = hub()
    const { home, projectsDir } = await running(h)
    const sub = join(projectsDir, 'proj', 'sid-a', 'subagents', 'agent-x.jsonl')
    mkdirSync(join(projectsDir, 'proj', 'sid-a', 'subagents'), { recursive: true })
    writeFileSync(sub, '')
    await bridge(home, 'tag-a')
    await postHook(home, hookBody('tag-a', { hook_event_name: 'PreToolUse', tool_name: 'Read', agent_id: 'x', transcript_path: sub }))
    append(sub, assistantLine('working'))
    append(sub, assistantLine('limit', { uuid: 'L1', isApiErrorMessage: true, apiError: 'usage_limit_reached' }))
    await waitFor(() => (h.connections[0]?.of('mirror').length ?? 0) > 0)
    const mirrors = h.connections[0]?.of('mirror') ?? []
    expect(mirrors.flatMap((m) => m.events)).toEqual([{ kind: 'limit', id: 'L1' }])
    expect(mirrors[0]?.tag).toBe('tag-a')
  })

  test('a prompt that is too long in the main transcript turns a busy session idle', async () => {
    const h = hub()
    const { home, projectsDir } = await running(h)
    const path = transcriptFile(projectsDir, 'sid-a')
    await bridge(home, 'tag-a')
    await postHook(home, hookBody('tag-a', { hook_event_name: 'SessionStart', transcript_path: path }))
    await postHook(home, hookBody('tag-a', { transcript_path: path }))
    expect((await getSessions(home))[0]?.status).toBe('busy')
    append(path, assistantLine('Prompt is too long', { isApiErrorMessage: true, error: 'invalid_request' }))
    await waitFor(() => (h.connections[0]?.of('mirror').length ?? 0) > 0)
    expect(h.connections[0]?.of('mirror').flatMap((m) => m.events)).toContainEqual({ kind: 'too_long', id: 'u-Prompt is too long' })
    expect((await getSessions(home))[0]?.status).toBe('idle')
  })

  test('a rate limit ends the turn only on a gemini or openai connection', async () => {
    const h = hub()
    const hubAccount = (id: string, kind: string) => ({ id, label: id, api: { kind, hub: { base: 'https://hub.test/c' } } })
    const accounts = [hubAccount('aaaa0001', 'gemini'), hubAccount('aaaa0002', 'openai'), hubAccount('aaaa0003', 'anthropic')]
    const { home } = await running(h, { config: { accounts }, rawConfig: true })
    const cases = [...accounts.map((a) => a.id), 'default', 'gone']
    for (const account of cases) {
      await bridge(home, account, { account })
      await postHook(home, hookBody(account, { session_id: `sid-${account}` }))
      await postHook(home, hookBody(account, { session_id: `sid-${account}`, hook_event_name: 'StopFailure', error: 'rate_limit' }))
    }
    const statuses = Object.fromEntries((await getSessions(home)).map((s) => [s.tag, s.status]))
    expect(statuses).toEqual({ aaaa0001: 'idle', aaaa0002: 'idle', aaaa0003: 'busy', default: 'busy', gone: 'busy' })
  })

  test('the tail of a session stops when its bridge goes away', async () => {
    const h = hub()
    const { home, projectsDir } = await running(h)
    const path = transcriptFile(projectsDir, 'sid-a')
    const b = await bridge(home, 'tag-a')
    await postHook(home, hookBody('tag-a', { hook_event_name: 'SessionStart', transcript_path: path }))
    b.ws.close()
    await waitFor(() => h.connections[0]?.of('sessionEvent').some((m) => m.event.kind === 'bridge' && !m.event.session.connected) === true)
    append(path, assistantLine('after the bridge left'))
    await Bun.sleep(800)
    expect(h.connections[0]?.of('mirror')).toEqual([])
  })
})

describe('adding repositories', () => {
  test('a repoAdd rewrites agent.json with mode 600 and the new favorite and announces it', async () => {
    const h = hub()
    const repos = tempDir()
    const path = join(repos, 'blog')
    mkdirSync(path, { recursive: true })
    const repo = 'git@github.com:acme/blog.git'
    const git = (_cwd: string, args: string[]) =>
      Promise.resolve(
        args[0] === 'rev-parse' ? { code: 0, out: `${path}\n` } : args[0] === 'remote' ? { code: 0, out: `${repo}\n` } : { code: 1, out: 'unexpected' },
      )
    const { home, agent } = await running(h, { config: { reposDir: repos }, rawConfig: true, runtime: { git } })
    await waitFor(() => h.connections.length === 1)
    h.connections[0]?.send({ type: 'command', requestId: 'r1', name: 'repoAdd', args: { label: 'blog', repo } })
    await waitFor(() => h.connections[0]?.of('result').some((m) => m.requestId === 'r1') === true)
    expect(h.connections[0]?.of('result').find((m) => m.requestId === 'r1')).toMatchObject({ ok: true })
    const file = join(home, 'agent.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const favorites = [
      { label: 'demo', path: '/x/demo' },
      { label: 'blog', path, repo },
    ]
    expect((JSON.parse(readFileSync(file, 'utf8')) as { favorites: unknown }).favorites).toEqual(favorites)
    expect(loadAgentConfig(home).favorites).toEqual(favorites)
    await waitFor(() => h.connections[0]?.of('favorites').length === 1)
    expect(h.connections[0]?.of('favorites')[0]?.favorites).toEqual(favorites)
    expect(agent.core.hello().favorites).toEqual(favorites)
  })
})

describe('keepAwake', () => {
  function awakeProbe() {
    const spawned: { killed: boolean }[] = []
    const awake = (): AwakeProcess => {
      const p = {
        killed: false,
        kill: () => {
          p.killed = true
        },
        exited: new Promise<unknown>(() => undefined),
      }
      spawned.push(p)
      return p
    }
    return { spawned, awake }
  }

  test('the awake process runs only while a session is live and stops with the agent', async () => {
    const h = hub()
    const { spawned, awake } = awakeProbe()
    const { home, agent } = await running(h, { config: { keepAwake: true }, runtime: { awake, platform: 'darwin' } })
    expect(spawned).toEqual([])
    const a = await bridge(home, 'tag-a')
    await waitFor(() => spawned.length === 1)
    const b = await bridge(home, 'tag-b')
    a.ws.close()
    await Bun.sleep(80)
    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.killed).toBe(false)
    b.ws.close()
    await waitFor(() => spawned[0]?.killed === true)
    await bridge(home, 'tag-c')
    await waitFor(() => spawned.length === 2)
    await agent.stop()
    expect(spawned[1]?.killed).toBe(true)
  })

  test('without keepAwake nothing is spawned', async () => {
    const h = hub()
    const { spawned, awake } = awakeProbe()
    const { home } = await running(h, { runtime: { awake, platform: 'darwin' } })
    await bridge(home, 'tag-a')
    await Bun.sleep(80)
    expect(spawned).toEqual([])
  })

  test('keepAwake off macOS is refused', async () => {
    const h = hub()
    const { awake } = awakeProbe()
    const failed = await running(h, { config: { keepAwake: true }, runtime: { awake, platform: 'linux' } }).then(
      () => '',
      (e: unknown) => (e instanceof Error ? e.message : String(e)),
    )
    expect(failed).toBe('keepAwake works only on macOS')
  })
})
