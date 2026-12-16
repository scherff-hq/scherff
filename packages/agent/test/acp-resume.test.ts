import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MirrorEvent, PastSession } from '@scherff/protocol'
import { chunkUpdate, pidAlive, waitUntil } from './support/acp'
import { withAcp, type AcpRig } from './support/acp-agent'
import { bridge, hookBody, postHook } from './support/agent-run'

const gone = (rig: AcpRig) => waitUntil(() => rig.pids().every((pid) => !pidAlive(pid)))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const resumable = { provider: { resume: true } }

const replay = {
  methods: {
    'session/load': { before: [chunkUpdate('old question', 'user_message_chunk'), chunkUpdate('old answer')] },
    'session/prompt': { before: [chunkUpdate('new answer')] },
  },
}

const stateOf = (rig: AcpRig) => JSON.parse(readFileSync(join(rig.run.home, 'state.json'), 'utf8')) as Record<string, Record<string, unknown>>

const texts = (events: MirrorEvent[]) => events.flatMap((e) => (e.kind === 'text' ? [e.text] : []))

async function pastOf(rig: AcpRig, provider: string | undefined): Promise<PastSession[]> {
  const result = await rig.command('pastSessions', { cwd: rig.cwd, ...(provider === undefined ? {} : { provider }) })
  if (!result.ok) throw new Error('pastSessions failed')
  return (result.data as { sessions: PastSession[] }).sessions
}

async function closeOnly(rig: AcpRig, tag: string): Promise<void> {
  const closed = await rig.command('close', { tag })
  expect(closed.ok).toBe(true)
  await gone(rig)
}

describe('acp state', () => {
  test('acp sessions live only in the acp field and Claude maps stay Claude only', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      const claude = await bridge(rig.run.home, 'c1')
      await postHook(rig.run.home, hookBody('c1', { hook_event_name: 'SessionStart', session_id: 'sid-a', cwd: rig.cwd }))
      await waitUntil(() => stateOf(rig).tags?.c1 === 'sid-a')
      const state = stateOf(rig)
      expect(state.tags).toEqual({ c1: 'sid-a' })
      expect(Object.keys(state.cwds ?? {})).toEqual(['sid-a'])
      expect(state.acp?.[tag]).toMatchObject({ provider: 'gemini', acpSessionId: 'fake-session-1', cwd: rig.cwd, live: true })
      claude.ws.close()
    })
  })

  test('the first prompt becomes the stored title', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      expect((await rig.command('inbound', { tag, text: 'fix the build please' })).ok).toBe(true)
      await rig.untilHook('Stop')
      expect(stateOf(rig).acp?.[tag]).toMatchObject({ title: 'fix the build please' })
    })
  })

  test('an agent that can load sessions declares past sessions too', async () => {
    await withAcp({}, resumable, (rig) => {
      expect(rig.conn.of('hello')[0]?.providers[1]?.capabilities).toMatchObject({ resume: true, pastSessions: true })
    })
    await withAcp({}, {}, (rig) => {
      expect(rig.conn.of('hello')[0]?.providers[1]?.capabilities).toMatchObject({ resume: false, pastSessions: false })
    })
  })
})

describe('past sessions', () => {
  test('are listed per folder and provider, newest first, from the store', async () => {
    const options = { ...resumable, extraProviders: [{ id: 'qwen', label: 'Qwen', resume: true }] }
    await withAcp({}, options, async (rig) => {
      const a = await rig.launch({ name: 'first' })
      await sleep(5)
      const b = await rig.launch({ name: 'second' })
      await sleep(5)
      await rig.launch({ provider: 'qwen', name: 'third' })
      await rig.launch({ cwd: rig.other, name: 'elsewhere' })
      expect(a).not.toBe(b)
      expect((await pastOf(rig, 'gemini')).map((p) => p.title)).toEqual(['second', 'first'])
      expect(await pastOf(rig, 'qwen')).toHaveLength(1)
      expect(await pastOf(rig, undefined)).toEqual([])
    })
  })
})

describe('resume by load', () => {
  test('loads the stored session and mirrors only the new turns', async () => {
    await withAcp(replay, resumable, async (rig) => {
      const first = await rig.launch()
      await closeOnly(rig, first)
      const done = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })
      expect(done.ok).toBe(true)
      await rig.untilHook('SessionStart', 2)
      const resumed = rig.hooks('SessionStart')[1]
      expect(resumed?.hook).toMatchObject({ source: 'resume', session_id: 'fake-session-1' })
      expect(resumed?.session).toMatchObject({ provider: 'gemini', connected: true })
      expect(rig.fake.requests('session/load')[0]?.params).toMatchObject({ sessionId: 'fake-session-1', cwd: rig.cwd, mcpServers: [{ name: 'scherff' }] })
      expect(rig.fake.requests('session/new')).toHaveLength(1)
      expect((await pastOf(rig, 'gemini')).length).toBeGreaterThan(0)
      expect(rig.mirrored()).toEqual([])
      expect((await rig.command('inbound', { tag: resumed?.hook.tag, text: 'next' })).ok).toBe(true)
      await rig.untilHook('Stop')
      expect(texts(rig.mirrored())).toEqual(['new answer'])
      expect(JSON.stringify(rig.conn.received)).not.toContain('old answer')
      expect(JSON.stringify(rig.conn.received)).not.toContain('old question')
    })
  })

  test('a failed load answers resume_failed once and starts nothing', async () => {
    const script = { methods: { 'session/load': { error: { code: -32603, message: 'no such session' } } } }
    await withAcp(script, resumable, async (rig) => {
      const first = await rig.launch()
      await closeOnly(rig, first)
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })
      expect(result).toMatchObject({ ok: false, error: { code: 'resume_failed', params: { provider: 'Gemini', machine: 'Laptop' } } })
      await gone(rig)
      expect(rig.hooks('SessionStart')).toHaveLength(1)
      expect(rig.hooks('SessionEnd')).toHaveLength(1)
    })
  })

  test('an agent that reports no loadSession fails cleanly and replays nothing', async () => {
    const caps = { agentCapabilities: { loadSession: false, promptCapabilities: { image: true } } }
    const script = { methods: { initialize: { result: { protocolVersion: 1, ...caps } }, 'session/load': { before: [chunkUpdate('old answer')] } } }
    await withAcp(script, resumable, async (rig) => {
      const first = await rig.launch()
      await closeOnly(rig, first)
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })
      expect(result).toMatchObject({ ok: false, error: { code: 'resume_failed' } })
      await gone(rig)
      expect(rig.fake.requests('session/load')).toHaveLength(0)
      expect(rig.mirrored()).toEqual([])
    })
  })

  test('an unknown session id is refused without starting a process', async () => {
    await withAcp({}, resumable, async (rig) => {
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'nope' })
      expect(result).toMatchObject({ ok: false, error: { code: 'resume_failed' } })
      expect(rig.fake.requests('initialize')).toHaveLength(0)
    })
  })

  test('a session that is already open is refused', async () => {
    await withAcp({}, resumable, async (rig) => {
      await rig.launch()
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })
      expect(result).toMatchObject({ ok: false, error: { code: 'session_open' } })
    })
  })

  test('a provider that does not declare resume refuses it', async () => {
    await withAcp({}, {}, async (rig) => {
      const first = await rig.launch()
      await closeOnly(rig, first)
      const result = await rig.command('resume', { cwd: rig.cwd, provider: 'gemini', sessionId: 'fake-session-1' })
      expect(result).toMatchObject({ ok: false, error: { code: 'resume_failed' } })
      expect(rig.fake.requests('session/load')).toHaveLength(0)
    })
  })
})

describe('agent restart', () => {
  test('a live session is loaded again under the same tag and keeps working', async () => {
    await withAcp(replay, resumable, async (rig) => {
      const tag = await rig.launch()
      const next = await rig.restart()
      await next.untilHook('SessionStart')
      expect(next.hooks('SessionStart')[0]?.hook).toMatchObject({ tag, source: 'resume', session_id: 'fake-session-1' })
      expect(rig.fake.requests('session/load')).toHaveLength(1)
      expect((await next.command('inbound', { tag, text: 'again' })).ok).toBe(true)
      await next.untilHook('Stop')
      expect(texts(next.mirrored())).toEqual(['new answer'])
    })
  })

  test('a session that was closed is not opened again while another live one is', async () => {
    await withAcp({}, resumable, async (rig) => {
      const closed = await rig.launch({ name: 'closed' })
      await closeOnly(rig, closed)
      const live = await rig.launch({ name: 'live' })
      const next = await rig.restart()
      await next.untilHook('SessionStart')
      expect(next.hooks('SessionStart')[0]?.hook).toMatchObject({ tag: live, source: 'resume' })
      expect(rig.fake.requests('session/load')).toHaveLength(1)
      expect(next.hooks().filter((h) => h.hook.tag === closed)).toEqual([])
    })
  })

  test('a load that fails reports the session ended with resume_failed and is not retried', async () => {
    const script = { methods: { 'session/load': { error: { code: -32603, message: 'gone' } } } }
    await withAcp(script, resumable, async (rig) => {
      const tag = await rig.launch()
      const next = await rig.restart()
      await next.untilHook('SessionEnd')
      expect(next.hooks('SessionEnd')[0]?.hook).toMatchObject({ tag, reason: 'resume_failed' })
      expect(next.hooks('SessionStart')).toHaveLength(0)
      expect(stateOf(rig).acp?.[tag]).toMatchObject({ live: false })
      await gone(rig)
    })
  })

  test('a provider without resume ends its sessions at restart with resume_failed', async () => {
    await withAcp({}, {}, async (rig) => {
      const tag = await rig.launch()
      const next = await rig.restart()
      await next.untilHook('SessionEnd')
      expect(next.hooks('SessionEnd')[0]?.hook).toMatchObject({ tag, reason: 'resume_failed' })
      expect(rig.fake.requests('session/load')).toHaveLength(0)
    })
  })
})
