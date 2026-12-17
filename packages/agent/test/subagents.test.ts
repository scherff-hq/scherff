import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastActivity, lastToolName, readSubagentContexts, readSubagents, subagentsDir } from '../src/index'

const limits = { maxListed: 2, tailBytes: 512 }

const meta = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ agentType: 'general-purpose', description: 'Sweep loops', model: 'claude-opus-5', finished: false, ...over })

const assistant = (...tools: string[]) =>
  `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }, ...tools.map((name) => ({ type: 'tool_use', name, input: {} }))] } })}\n`

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'sh-sub-'))
  dirs.push(root)
  const transcript = join(root, 'sess-1.jsonl')
  const dir = subagentsDir(transcript)
  mkdirSync(dir, { recursive: true })
  const add = (id: string, metaText: string, lines: string, mtime: number) => {
    writeFileSync(join(dir, `agent-${id}.meta.json`), metaText)
    writeFileSync(join(dir, `agent-${id}.jsonl`), lines)
    utimesSync(join(dir, `agent-${id}.jsonl`), mtime, mtime)
  }
  return { transcript, dir, add }
}

describe('subagentsDir', () => {
  test('sits next to the transcript under its session id', () => {
    expect(subagentsDir('/p/proj/abc.jsonl')).toBe('/p/proj/abc/subagents')
  })
})

describe('lastToolName', () => {
  test('takes the last tool_use of the last line that has one', () => {
    expect(lastToolName(`${assistant('Read', 'Grep')}${JSON.stringify({ type: 'user', message: { content: 'r' } })}\n`, false)).toBe('Grep')
  })

  test('drops the first partial line of a truncated tail and skips junk', () => {
    expect(lastToolName(`{"cut":\n${assistant('Edit')}not json\n`, true)).toBe('Edit')
    expect(lastToolName('partial Bash"}]}}\n', true)).toBeUndefined()
  })

  test('returns undefined without tool calls', () => {
    expect(lastToolName(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } }), false)).toBeUndefined()
  })
})

const turn = (...content: Record<string, unknown>[]) => `${JSON.stringify({ type: 'assistant', message: { content } })}\n`
const use = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use', name, input })
const said = (value: string) => ({ type: 'text', text: value })

describe('lastActivity', () => {
  test('prefers the description of the last tool call', () => {
    expect(lastActivity(turn(said('Looking.'), use('Bash', { description: 'Run the\n  unit tests', command: 'bun test' })), false)).toBe('Run the unit tests')
  })

  test('falls back to the first sentence of the message text', () => {
    expect(lastActivity(turn(said('Checking the parser.  Then the rest.'), use('Read', { file_path: '/a/b.ts' })), false)).toBe('Checking the parser.')
    expect(lastActivity(turn(said('no full stop here'), use('Bash', { description: '' })), false)).toBe('no full stop here')
  })

  test('falls back to the tool name with the basename of its target', () => {
    expect(lastActivity(turn(use('Read', { file_path: '/src/deep/files.ts' })), false)).toBe('Read files.ts')
    expect(lastActivity(turn(use('Grep', { path: '/src/lib', pattern: 'x' })), false)).toBe('Grep lib')
    expect(lastActivity(turn(use('Glob', { pattern: '**/*.ts' })), false)).toBe('Glob *.ts')
    expect(lastActivity(turn(use('Task', {})), false)).toBe('Task')
  })

  test('cuts at 120 characters with an ellipsis and uses the newest assistant entry', () => {
    const out = lastActivity(`${turn(said('Old one.'))}${turn(use('Bash', { description: 'x'.repeat(200) }))}`, false)
    expect(out).toBe(`${'x'.repeat(119)}…`)
    expect(lastActivity(JSON.stringify({ type: 'user', message: { content: [said('u')] } }), false)).toBeUndefined()
  })
})

describe('readSubagents', () => {
  test('fills the activity of running agents only', () => {
    const f = fixture()
    f.add('a', meta({ description: 'A' }), turn(use('Read', { file_path: '/x/files.ts' })), 1000)
    f.add('b', meta({ description: 'B', finished: true }), turn(use('Read', { file_path: '/x/files.ts' })), 2000)
    const snap = readSubagents(f.transcript, limits, 9)
    expect(snap.running[0]?.activity).toBe('Read files.ts')
    expect(snap.finished[0]?.activity).toBeUndefined()
  })

  test('splits running from finished, sorts them, caps the lists and keeps the totals', () => {
    const f = fixture()
    f.add('a', meta({ description: 'A' }), assistant('Read'), 1000)
    f.add('b', meta({ description: 'B' }), assistant('Bash'), 2000)
    f.add('c', meta({ description: 'C' }), assistant('Edit'), 3000)
    f.add('d', meta({ description: 'D', finished: true }), assistant('Edit'), 1500)
    f.add('e', meta({ description: 'E', finished: true }), assistant('Edit'), 2500)
    f.add('f', meta({ description: 'F', finished: true }), assistant('Edit'), 500)
    const snap = readSubagents(f.transcript, limits, 9999)
    expect(snap.now).toBe(9999)
    expect(snap.runningCount).toBe(3)
    expect(snap.finishedCount).toBe(3)
    expect(snap.running).toHaveLength(2)
    expect(snap.finished.map((a) => a.description)).toEqual(['E', 'D'])
    expect(snap.finished[0]?.tool).toBeUndefined()
    expect(snap.finished[0]?.lastActivityAt).toBe(2500 * 1000)
  })

  test('running entries carry model, type, label and the last tool from the tail only', () => {
    const f = fixture()
    f.add('a', meta(), `${assistant('Read')}${'x'.repeat(2000)}\n${assistant('Edit')}`, 1000)
    appendFileSync(join(f.dir, 'agent-a.jsonl'), assistant('Grep'))
    const [a] = readSubagents(f.transcript, limits, 0).running
    expect(a).toMatchObject({ description: 'Sweep loops', model: 'claude-opus-5', agentType: 'general-purpose', tool: 'Grep' })
    expect(a?.startedAt).toBeGreaterThan(0)
  })

  test('falls back to pickedEffortModel and agentType, and tolerates a missing transcript or bad meta', () => {
    const f = fixture()
    f.add('a', JSON.stringify({ agentType: 'Explore', pickedEffortModel: 'm1', finished: false }), '', 1000)
    writeFileSync(join(f.dir, 'agent-b.meta.json'), '{broken')
    writeFileSync(join(f.dir, 'agent-c.meta.json'), meta({ description: 'No transcript' }))
    const snap = readSubagents(f.transcript, limits, 0)
    const pairs = snap.running.map((a) => [a.description, a.model])
    expect(pairs).toContainEqual(['Explore', 'm1'])
    expect(pairs).toContainEqual(['No transcript', 'claude-opus-5'])
    expect(snap.runningCount).toBe(2)
  })

  test('a session without a subagents directory is empty', () => {
    const root = mkdtempSync(join(tmpdir(), 'sh-sub-'))
    dirs.push(root)
    expect(readSubagents(join(root, 's.jsonl'), limits, 5)).toEqual({ now: 5, runningCount: 0, finishedCount: 0, running: [], finished: [] })
  })
})

describe('agents whose meta never got the finished flag', () => {
  test('counts as finished when the parent transcript holds a result for its tool call', () => {
    const f = fixture()
    f.add('stale', meta({ toolUseId: 'toolu_old', description: 'Old task' }), assistant('Read'), 1000)
    f.add('live', meta({ toolUseId: 'toolu_new', description: 'Live task' }), assistant('Edit'), 2000)
    writeFileSync(f.transcript, `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_old' }] } })}\n`)
    const snap = readSubagents(f.transcript, limits, 0)
    expect(snap.running.map((a) => a.description)).toEqual(['Live task'])
    expect(snap.finished.map((a) => a.description)).toEqual(['Old task'])
  })

  test('stays running while the parent transcript has no result for it', () => {
    const f = fixture()
    f.add('live', meta({ toolUseId: 'toolu_new' }), assistant('Edit'), 2000)
    writeFileSync(f.transcript, '')
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
  })
})

describe('background agents', () => {
  const notification = (id: string) =>
    `${JSON.stringify({ type: 'user', message: { role: 'user', content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>` } })}\n`
  const launched = (toolUseId: string) => `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: toolUseId }] } })}\n`

  test('stays running after its launch result until its task notification arrives', () => {
    const f = fixture()
    f.add('bg1', meta({ toolUseId: 'toolu_bg', requestShape: 'background' }), assistant('Edit'), 2000)
    writeFileSync(f.transcript, launched('toolu_bg'))
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
    appendFileSync(f.transcript, notification('bg1'))
    const snap = readSubagents(f.transcript, limits, 0)
    expect(snap.runningCount).toBe(0)
    expect(snap.finishedCount).toBe(1)
  })

  test('a quoted notification inside a tool result does not finish it', () => {
    const f = fixture()
    f.add('bg2', meta({ toolUseId: 'toolu_bg2', requestShape: 'background' }), assistant('Edit'), 2000)
    const quoted = `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_bg2', content: notification('bg2') }] } })}\n`
    writeFileSync(f.transcript, quoted)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
  })

  const queued = (id: string) =>
    `${JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>completed</status>\n</task-notification>` } })}\n`
  const handBack = (id: string) =>
    `${JSON.stringify({ type: 'user', message: { role: 'user', content: `Another Claude session sent a message:\n<agent-message from="${id}">\n[Subagent hand-back] report\n</agent-message>` } })}\n`
  const resumed = (id: string) =>
    `${JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `toolu_send_${id}`, content: [{ type: 'text', text: JSON.stringify({ success: true, resumedAgentId: id }) }] }] }, toolUseResult: { success: true, resumedAgentId: id } })}\n`
  const turnEnd = (pending?: number) =>
    `${JSON.stringify({ type: 'system', subtype: 'turn_duration', durationMs: 1, ...(pending === undefined ? {} : { pendingBackgroundAgentCount: pending }) })}\n`
  const blob = (body: string) => `${JSON.stringify({ type: 'api-request-blob', body })}\n`
  const background = (f: ReturnType<typeof fixture>, id: string) => {
    f.add(id, meta({ toolUseId: `toolu_${id}`, requestShape: 'background' }), assistant('Edit'), 2000)
  }

  test('finishes on a notification written only as a queued command', () => {
    const f = fixture()
    background(f, 'bg3')
    writeFileSync(f.transcript, `${launched('toolu_bg3')}${queued('bg3')}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(0)
  })

  test('finishes on its hand-back message', () => {
    const f = fixture()
    background(f, 'bg4')
    writeFileSync(f.transcript, `${launched('toolu_bg4')}${handBack('bg4')}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(0)
  })

  test('runs again after a resume until a later notification', () => {
    const f = fixture()
    background(f, 'bg5')
    writeFileSync(f.transcript, `${launched('toolu_bg5')}${queued('bg5')}${resumed('bg5')}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
    appendFileSync(f.transcript, queued('bg5'))
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(0)
  })

  test('request echoes do not move its start or end', () => {
    const f = fixture()
    background(f, 'bg6')
    writeFileSync(f.transcript, `${launched('toolu_bg6')}${resumed('bg6')}${queued('bg6')}${blob(resumed('bg6'))}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(0)
    background(f, 'bg7')
    appendFileSync(f.transcript, `${launched('toolu_bg7')}${blob(queued('bg7'))}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
  })

  test('finishes once a later turn reports no pending background agents', () => {
    const f = fixture()
    background(f, 'bg8')
    writeFileSync(f.transcript, `${launched('toolu_bg8')}${turnEnd(1)}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
    appendFileSync(f.transcript, turnEnd())
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(0)
  })

  test('a turn end counts only when the transcript reports pending agents and only for earlier launches', () => {
    const f = fixture()
    background(f, 'bg9')
    writeFileSync(f.transcript, `${launched('toolu_bg9')}${turnEnd()}`)
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
    appendFileSync(f.transcript, `${turnEnd(1)}${turnEnd()}`)
    background(f, 'bg10')
    appendFileSync(f.transcript, launched('toolu_bg10'))
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(1)
    background(f, 'bg11')
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(2)
  })

  test('foreground agents still finish on their tool result', () => {
    const f = fixture()
    f.add('fg', meta({ toolUseId: 'toolu_fg', requestShape: 'foreground' }), assistant('Read'), 2000)
    writeFileSync(f.transcript, launched('toolu_fg'))
    expect(readSubagents(f.transcript, limits, 0).runningCount).toBe(0)
  })
})

describe('readSubagentContexts', () => {
  const turn = (input: number, cacheRead: number, over: Record<string, unknown> = {}) =>
    `${JSON.stringify({ type: 'assistant', isSidechain: true, message: { usage: { input_tokens: input, cache_creation_input_tokens: 5, cache_read_input_tokens: cacheRead, output_tokens: 99_999 }, content: [] }, ...over })}\n`

  test('context is the latest turn input plus cache, not the cumulative spend', () => {
    const f = fixture()
    f.add('a', meta(), `${turn(100, 90_000)}${turn(10, 2000)}`, 1000)
    expect(readSubagentContexts(f.transcript, 4096)).toEqual([{ id: 'a', description: 'Sweep loops', used: 2015, finished: false }])
  })

  test('finished agents carry no usage and unreadable transcripts stay undefined', () => {
    const f = fixture()
    f.add('done', meta({ finished: true }), turn(1, 1), 1000)
    writeFileSync(join(f.dir, 'agent-nolog.meta.json'), meta())
    const byId = Object.fromEntries(readSubagentContexts(f.transcript, 4096).map((c) => [c.id, c]))
    expect(byId.done).toMatchObject({ finished: true, used: undefined })
    expect(byId.nolog).toMatchObject({ finished: false, used: undefined })
  })
})
