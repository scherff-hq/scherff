import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { AgentState, SessionTable } from '../src/index'
import { bootId } from '../src/sessions/boot-id'
import { InterruptedSessions } from '../src/sessions/interrupted'
import { encodeCwd } from '../src/transcript/resume-index'
import { bridge, hookBody, postHook, runAgent } from './support/agent-run'
import { startHubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, hookEvent, tempDir } from './support/sessions'

afterEach(cleanupDirs)

const prompt = { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Fix the cart' } }

function machine() {
  const home = tempDir()
  const projectsDir = join(home, 'projects')
  const statePath = join(home, 'state.json')
  const start = async (boot: string | undefined) => {
    const state = new AgentState(statePath)
    const table = new SessionTable({ state, projectsDir })
    const interrupted = new InterruptedSessions({ state, table, bootId: () => Promise.resolve(boot) })
    await interrupted.start()
    return { state, table, interrupted }
  }
  const open = (table: SessionTable, tag: string, sessionId: string, lines: object[] = [prompt]) => {
    const dir = join(projectsDir, encodeCwd('/x'))
    mkdirSync(dir, { recursive: true })
    if (lines.length > 0) writeFileSync(join(dir, `${sessionId}.jsonl`), lines.map((l) => `${JSON.stringify(l)}\n`).join(''))
    table.onBridgeHello({ tag, cwd: '/x', pid: 1, account: 'default' })
    table.applyHook(hookEvent({ tag, pid: 1, hook_event_name: 'SessionStart', session_id: sessionId, cwd: '/x' }))
  }
  return { start, open }
}

const end = (table: SessionTable, tag: string, sessionId: string) =>
  table.applyHook(hookEvent({ tag, pid: 1, hook_event_name: 'SessionEnd', session_id: sessionId, cwd: '/x' }))

test('after a machine restart only the sessions that were not closed are listed', async () => {
  const m = machine()
  const { table } = await m.start('boot-1')
  m.open(table, 'a', 'sid-a')
  m.open(table, 'b', 'sid-b')
  m.open(table, 'empty', 'sid-empty', [])
  end(table, 'b', 'sid-b')
  expect((await m.start('boot-1')).interrupted.list()).toEqual([])
  expect((await m.start('boot-2')).interrupted.list()).toEqual([{ sessionId: 'sid-a', cwd: '/x' }])
})

test('a session that has turns but no title yet counts, one with only bookkeeping lines does not', async () => {
  const m = machine()
  const { table } = await m.start('boot-1')
  const turn = { type: 'user', message: { role: 'user', content: '<channel source="scherff">hi</channel>' } }
  m.open(table, 'a', 'sid-a', [{ type: 'attachment', content: 'x'.repeat(300_000) }, turn])
  m.open(table, 'b', 'sid-b', [{ type: 'mode' }])
  expect((await m.start('boot-2')).interrupted.list().map((s) => s.sessionId)).toEqual(['sid-a'])
})

test('leftovers from before this feature are not opened, and an unknown boot changes nothing', async () => {
  const m = machine()
  const { table } = await m.start(undefined)
  m.open(table, 'a', 'sid-a')
  expect((await m.start('boot-1')).interrupted.list()).toEqual([])
  expect((await m.start(undefined)).interrupted.list()).toEqual([])
})

test('a session that is open again leaves the list, and the rest are given up after two sweeps', async () => {
  const m = machine()
  const { table } = await m.start('boot-1')
  m.open(table, 'a', 'sid-a')
  m.open(table, 'b', 'sid-b')
  const next = await m.start('boot-2')
  m.open(next.table, 'a2', 'sid-a')
  expect(next.interrupted.list()).toEqual([{ sessionId: 'sid-b', cwd: '/x' }])
  next.interrupted.sweep()
  expect((await m.start('boot-2')).interrupted.list().map((s) => s.sessionId)).toEqual(['sid-a', 'sid-b'])
  next.interrupted.sweep()
  expect(next.interrupted.list()).toEqual([])
  expect(next.state.load()).toMatchObject({ boot: 'boot-2', tags: { a2: 'sid-a' } })
})

test('a session that died without closing is not opened by a later machine restart', async () => {
  const m = machine()
  const { table, interrupted } = await m.start('boot-1')
  m.open(table, 'a', 'sid-a')
  m.open(table, 'b', 'sid-b')
  table.onBridgeGone('a')
  interrupted.sweep()
  interrupted.sweep()
  expect((await m.start('boot-2')).interrupted.list().map((s) => s.sessionId)).toEqual(['sid-b'])
})

test('the boot id comes from sysctl on macOS and is unknown on other systems', async () => {
  const calls: string[][] = []
  const exec = (cmd: string[]) => (calls.push(cmd), Promise.resolve({ code: 0, out: 'ABC\n' }))
  expect(await bootId('darwin', exec)).toBe('ABC')
  expect(calls).toEqual([['/usr/sbin/sysctl', '-n', 'kern.bootsessionuuid']])
  expect(await bootId('darwin', () => Promise.resolve({ code: 1, out: 'no' }))).toBeUndefined()
  expect(await bootId('win32', exec)).toBeUndefined()
})

test('the agent tells the hub about the sessions a machine restart cut off', async () => {
  const hub = startHubDouble({})
  const first = await runAgent(hub, { runtime: { bootId: () => Promise.resolve('boot-1') } })
  const dir = join(first.projectsDir, encodeCwd('/x/demo'))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'sid-a.jsonl'), `${JSON.stringify(prompt)}\n`)
  await bridge(first.home, 'tag-a', { cwd: '/x/demo' })
  await postHook(first.home, hookBody('tag-a'))
  await first.stop()
  const second = await runAgent(hub, { home: first.home, runtime: { bootId: () => Promise.resolve('boot-2'), projectsDir: first.projectsDir } })
  await waitFor(() => hub.connections.length === 2)
  await waitFor(() => (hub.connections[1]?.of('hello').length ?? 0) > 0)
  expect(hub.connections[1]?.of('hello')[0]?.interrupted).toEqual([{ sessionId: 'sid-a', cwd: '/x/demo' }])
  await second.stop()
  hub.stop()
})
