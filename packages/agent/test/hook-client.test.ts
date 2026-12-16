import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import {
  ASK_TIMEOUT_MS,
  HOOK_ASK_TIMEOUT_MS,
  HOOK_TIMEOUT_MS,
  buildHookRequest,
  hookTimeout,
  runHook,
  localEndpoint,
  startLocalApi,
  SessionTable,
  type LocalApi,
} from '../src/index'
import { HOOK_TOKEN, baseEvents, stopApis } from './support/local'
import { cleanupDirs, shortDir, tempDir, tempState } from './support/sessions'

const stdin = JSON.stringify({ session_id: 's1', cwd: '/x', hook_event_name: 'Stop', transcript_path: '/t' })

describe('buildHookRequest', () => {
  test('null without a tag', () => {
    expect(buildHookRequest(stdin, {})).toBeNull()
    expect(buildHookRequest(stdin, { SCHERFF_TAG: '' })).toBeNull()
  })

  test('null on bad json', () => {
    expect(buildHookRequest('nope', { SCHERFF_TAG: 'a' })).toBeNull()
    expect(buildHookRequest('[1]', { SCHERFF_TAG: 'a' })).toBeNull()
    expect(buildHookRequest('{"tag":"x"}', { SCHERFF_TAG: 'a' })).toBeNull()
  })

  test('the tag from the environment wins over one in the payload', () => {
    const ev = buildHookRequest(JSON.stringify({ ...JSON.parse(stdin), tag: 'spoof' }), { SCHERFF_TAG: 'abc' })
    expect(ev?.tag).toBe('abc')
    expect(ev?.session_id).toBe('s1')
    expect(ev?.hook_event_name).toBe('Stop')
  })

  test('the pid is attached only when given', () => {
    expect(buildHookRequest(stdin, { SCHERFF_TAG: 'abc' }, 4242)?.pid).toBe(4242)
    expect(buildHookRequest(stdin, { SCHERFF_TAG: 'abc' })).not.toHaveProperty('pid')
  })
})

describe('hook timeouts', () => {
  test('a question hook waits 590 s, anything else 3 s', () => {
    const base = { tag: 't', session_id: 's', cwd: '/' }
    expect(hookTimeout({ ...base, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' })).toBe(590_000)
    expect(hookTimeout({ ...base, hook_event_name: 'Stop' })).toBe(3000)
    expect(hookTimeout({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash' })).toBe(HOOK_TIMEOUT_MS)
    expect(HOOK_TIMEOUT_MS).toBe(3000)
  })

  test('the hook client outlasts the agent question timeout', () => {
    expect(ASK_TIMEOUT_MS).toBe(585_000)
    expect(HOOK_ASK_TIMEOUT_MS).toBe(590_000)
    expect(HOOK_ASK_TIMEOUT_MS).toBeGreaterThan(ASK_TIMEOUT_MS)
  })
})

describe('hook client against a local api', () => {
  const reply = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } }
  let dir: string
  let api: LocalApi
  let seen: Record<string, unknown> | undefined

  beforeAll(async () => {
    dir = shortDir()
    const table = new SessionTable({ state: tempState(), projectsDir: join(tempDir(), 'p') })
    table.onBridgeHello({ tag: 'tg', cwd: '/' })
    api = await startLocalApi({
      socketPath: localEndpoint(dir).socketPath,
      table,
      hookToken: HOOK_TOKEN,
      events: baseEvents({
        onHook: (ev) => {
          seen = ev
          return Promise.resolve(reply)
        },
      }),
    })
  })

  afterAll(() => {
    api.stop()
    stopApis()
    cleanupDirs()
  })

  afterEach(() => {
    seen = undefined
  })

  const run = (env: Record<string, string>, home = dir) =>
    Bun.spawn(['bun', join(import.meta.dir, '..', 'bin', 'scherff-hook.ts'), HOOK_TOKEN], {
      env: { ...process.env, SCHERFF_TAG: '', ...env, SCHERFF_DIR: home },
      stdin: new Blob([JSON.stringify({ session_id: 's', cwd: '/', hook_event_name: 'PreToolUse' })]),
      stdout: 'pipe',
      stderr: 'pipe',
    })

  async function finish(proc: ReturnType<typeof run>) {
    const out = await new Response(proc.stdout).text()
    const err = await new Response(proc.stderr).text()
    return { out, err, code: await proc.exited }
  }

  test('the script relays the response of the agent', async () => {
    const r = await finish(run({ SCHERFF_TAG: 'tg' }))
    expect(r.code).toBe(0)
    expect(JSON.parse(r.out)).toEqual(reply)
    expect(seen?.tag).toBe('tg')
  })

  test('the script is silent without a tag', async () => {
    const r = await finish(run({}))
    expect(r).toEqual({ out: '', err: '', code: 0 })
    expect(seen).toBeUndefined()
  })

  test('the script exits silently when no agent runs', async () => {
    const r = await finish(run({ SCHERFF_TAG: 'tg' }, join(shortDir(), 'none')))
    expect(r).toEqual({ out: '', err: '', code: 0 })
  })

  test('runHook returns the serialized reply and an empty string for an empty reply', async () => {
    const endpoint = localEndpoint(dir)
    expect(JSON.parse(await runHook(stdin, { env: { SCHERFF_TAG: 'tg' }, endpoint, token: HOOK_TOKEN }))).toEqual(reply)
    expect(await runHook(stdin, { env: {}, endpoint, token: HOOK_TOKEN })).toBe('')
    expect(await runHook(stdin, { env: { SCHERFF_TAG: 'unknown' }, endpoint, token: HOOK_TOKEN })).toBe('')
  })

  test('runHook sends the pid it was given', async () => {
    await runHook(stdin, { env: { SCHERFF_TAG: 'tg' }, endpoint: localEndpoint(dir), pid: 4242, token: HOOK_TOKEN })
    expect(seen?.pid).toBe(4242)
  })
})
