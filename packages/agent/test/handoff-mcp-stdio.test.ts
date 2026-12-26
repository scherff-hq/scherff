import { afterEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { setupApi, stopApis } from './support/local'
import { tempDir } from './support/sessions'

afterEach(stopApis)

const SCRIPT = join(import.meta.dir, '..', 'bin', 'scherff-handoff.ts')

async function connect(dir: string, tag: string): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--no-env-file', SCRIPT],
    env: { SCHERFF_DIR: dir, SCHERFF_TAG: tag, HOME: tempDir() },
  })
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(transport)
  return client
}

describe('the scherff-handoff script over stdio', () => {
  test('lists the handoff tool and hands the note text to the agent', async () => {
    const seen: string[][] = []
    const alarmSeen: unknown[] = []
    const { dir } = await setupApi({
      onAlarm: (tag, op) => {
        alarmSeen.push([tag, op])
        return Promise.resolve({ ok: true, data: { kind: 'list', alarms: [] } })
      },
      onHandoffNote: (tag, note) => {
        seen.push([tag, note])
        return Promise.resolve({ ok: true, title: 'next 2' })
      },
    })
    const client = await connect(dir, 't1')
    try {
      expect(client.getInstructions()).toContain('alarms')
      const listed = await client.listTools()
      expect(listed.tools.map((t) => t.name)).toEqual(['handoff', 'send_file', 'alarm', 'watch_job', 'stop_watching_job', 'list_jobs', 'start_job'])
      expect(listed.tools[0]?.inputSchema.required).toEqual(['note'])
      const called = await client.callTool({ name: 'handoff', arguments: { note: 'the note' } })
      expect(called).toEqual({ content: [{ type: 'text', text: 'handed off to next 2' }] })
      expect(seen).toEqual([['t1', 'the note']])
      const bad = await client.callTool({ name: 'handoff', arguments: {} })
      expect(bad.isError).toBe(true)
      const alarms = await client.callTool({ name: 'alarm', arguments: { action: 'list' } })
      expect(alarms).toEqual({ content: [{ type: 'text', text: 'no alarms' }] })
      expect(alarmSeen).toEqual([['t1', { kind: 'list' }]])
    } finally {
      await client.close()
    }
  })

  test('an empty SCHERFF_TAG lists nothing and refuses the call', async () => {
    const { dir } = await setupApi({ onHandoffNote: () => Promise.resolve({ ok: true }) })
    const client = await connect(dir, '')
    try {
      expect(client.getInstructions()).toBeUndefined()
      expect((await client.listTools()).tools).toEqual([])
      const called = await client.callTool({ name: 'handoff', arguments: { note: 'x' } })
      expect(called.isError).toBe(true)
    } finally {
      await client.close()
    }
  })
})
