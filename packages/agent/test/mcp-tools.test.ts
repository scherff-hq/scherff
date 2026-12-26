import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { JobOp, JobOutcome, JobSnapshot } from '@scherff/protocol'
import { setupApi, stopApis } from './support/local'
import { tempDir } from './support/sessions'

afterEach(stopApis)

const BIN = join(import.meta.dir, '..', 'bin')

async function connect(script: string, dir: string, tag: string): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--no-env-file', join(BIN, script)],
    env: { SCHERFF_DIR: dir, SCHERFF_TAG: tag, HOME: tempDir() },
  })
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(transport)
  return client
}

const annotated = (title: string, readOnlyHint: boolean, destructiveHint: boolean, idempotentHint: boolean, openWorldHint: boolean) => ({
  title,
  readOnlyHint,
  destructiveHint,
  idempotentHint,
  openWorldHint,
})

const EXPECTED = {
  send_file: annotated('Send file to user', false, false, false, true),
  handoff: annotated('Hand off to new session', false, false, false, false),
  alarm: annotated('Manage alarms', false, true, false, false),
  watch_job: annotated('Watch job', false, false, false, false),
  stop_watching_job: annotated('Stop watching job', false, false, true, false),
  list_jobs: annotated('List watched jobs', true, false, true, false),
  start_job: annotated('Start job', false, true, false, true),
}

const snapshot: JobSnapshot = {
  id: 'j1',
  tag: 't1',
  name: 'matrix',
  state: 'running',
  done: 1,
  fail: 0,
  diff: 0,
  total: 4,
  logPath: '/w/build.log',
  silent: false,
  startedAt: 1,
  activityAt: 2,
  updatedAt: 3,
}

function textOf(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as { type: string; text: string }[]
  return content[0]?.text ?? ''
}

describe('tools/list annotations', () => {
  test('the handoff server lists every tool with its annotations', async () => {
    const { dir } = await setupApi()
    const client = await connect('scherff-handoff.ts', dir, 't1')
    try {
      const tools = (await client.listTools()).tools
      expect(tools.map((t) => t.name)).toEqual(['handoff', 'send_file', 'alarm', 'watch_job', 'stop_watching_job', 'list_jobs', 'start_job'])
      for (const [name, annotations] of Object.entries(EXPECTED)) expect(tools.find((t) => t.name === name)?.annotations).toEqual(annotations)
    } finally {
      await client.close()
    }
  })

  test('the bridge server lists every tool with its annotations', async () => {
    const { dir } = await setupApi()
    const client = await connect('scherff-bridge.ts', dir, 't1')
    try {
      const tools = (await client.listTools()).tools
      expect(tools.map((t) => t.name)).toEqual(['send_file', 'handoff', 'alarm', 'watch_job', 'stop_watching_job', 'list_jobs', 'start_job'])
      for (const [name, annotations] of Object.entries(EXPECTED)) expect(tools.find((t) => t.name === name)?.annotations).toEqual(annotations)
    } finally {
      await client.close()
    }
  })
})

describe('tool calls over the handoff server', () => {
  test('handoff with a valid note and with no note', async () => {
    const { dir } = await setupApi({ onHandoffNote: () => Promise.resolve({ ok: true, title: 'next' }) })
    const client = await connect('scherff-handoff.ts', dir, 't1')
    try {
      expect(textOf(await client.callTool({ name: 'handoff', arguments: { note: 'n' } }))).toBe('handed off to next')
      expect((await client.callTool({ name: 'handoff', arguments: {} })).isError).toBe(true)
    } finally {
      await client.close()
    }
  })

  test('send_file with a valid path and with no path', async () => {
    const seen: string[][] = []
    const { dir } = await setupApi({
      onSendFile: (tag, path) => {
        seen.push([tag, path])
        return Promise.resolve({ ok: true })
      },
    })
    const client = await connect('scherff-handoff.ts', dir, 't1')
    try {
      expect(textOf(await client.callTool({ name: 'send_file', arguments: { path: '/x/a.png' } }))).toBe('sent')
      expect(seen).toEqual([['t1', '/x/a.png']])
      expect((await client.callTool({ name: 'send_file', arguments: {} })).isError).toBe(true)
    } finally {
      await client.close()
    }
  })

  test('alarm with a valid list and with an unknown action', async () => {
    const { dir } = await setupApi({ onAlarm: () => Promise.resolve({ ok: true, data: { kind: 'list', alarms: [] } }) })
    const client = await connect('scherff-handoff.ts', dir, 't1')
    try {
      expect(textOf(await client.callTool({ name: 'alarm', arguments: { action: 'list' } }))).toBe('no alarms')
      expect((await client.callTool({ name: 'alarm', arguments: { action: 'explode' } })).isError).toBe(true)
    } finally {
      await client.close()
    }
  })

  test('watch_job, stop_watching_job and list_jobs with valid and invalid arguments', async () => {
    const ops: JobOp[] = []
    const { dir } = await setupApi({
      onJob: (_tag, op) => {
        ops.push(op)
        const outcome: JobOutcome =
          op.kind === 'list'
            ? { ok: true, data: { kind: 'list', jobs: [] } }
            : op.kind === 'stop'
              ? { ok: true, data: { kind: 'stopped', job: { ...snapshot, state: 'stopped' } } }
              : { ok: true, data: { kind: 'watching', job: snapshot } }
        return Promise.resolve(outcome)
      },
    })
    const client = await connect('scherff-handoff.ts', dir, 't1')
    try {
      expect(textOf(await client.callTool({ name: 'watch_job', arguments: { name: 'matrix', log_path: '/w/build.log' } }))).toContain('job j1 "matrix"')
      expect((await client.callTool({ name: 'watch_job', arguments: { name: 'matrix' } })).isError).toBe(true)
      expect(textOf(await client.callTool({ name: 'stop_watching_job', arguments: { id: 'j1' } }))).toContain('stopped')
      expect((await client.callTool({ name: 'stop_watching_job', arguments: {} })).isError).toBe(true)
      expect(textOf(await client.callTool({ name: 'list_jobs', arguments: {} }))).toBe('no jobs')
      expect((await client.callTool({ name: 'list_jobs', arguments: { extra: 1 } })).isError).toBe(true)
      expect(ops.map((op) => op.kind)).toEqual(['watch', 'stop', 'list'])
    } finally {
      await client.close()
    }
  })
})
