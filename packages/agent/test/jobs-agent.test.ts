import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { agentToBridgeSchema } from '@scherff/protocol'
import { runAgent, type RunningAgent } from './support/agent-run'
import { startHubDouble, type HubDouble } from './support/hub-double'
import { waitFor } from './support/local'
import { cleanupDirs, tempDir } from './support/sessions'
import { openBridge } from './support/local'
import { localEndpoint } from '../src/index'

const cleanups: (() => void | Promise<void>)[] = []

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
  cleanupDirs()
})

async function running(): Promise<{ hub: HubDouble; run: RunningAgent }> {
  const hub = startHubDouble()
  cleanups.push(() => {
    hub.stop()
  })
  const run = await runAgent(hub)
  cleanups.push(() => run.stop())
  return { hub, run }
}

describe('jobs through the agent', () => {
  test('a watch_job frame registers the job, answers with its id and sends a jobUpdate to the hub', async () => {
    const { hub, run } = await running()
    const log = join(tempDir(), 'build.log')
    writeFileSync(log, 'RUN a\nPASS a\n')
    await waitFor(() => hub.connections[0]?.open === true)
    const { ws, received } = await openBridge(localEndpoint(run.home), 'tag-a')
    ws.send(
      JSON.stringify({
        type: 'job',
        id: 'x1',
        op: { kind: 'watch', name: 'matrix', logPath: log, total: 4, patterns: { done: '^PASS', current: '^RUN (\\S+)' } },
      }),
    )
    await waitFor(() => received.some((m) => m.type === 'job_result'))
    const reply = agentToBridgeSchema.parse(received.find((m) => m.type === 'job_result'))
    if (reply.type !== 'job_result' || !reply.outcome.ok || reply.outcome.data.kind !== 'watching') throw new Error('not watching')
    const { job } = reply.outcome.data
    expect(job).toMatchObject({ name: 'matrix', tag: 'tag-a', done: 1, current: 'a', total: 4, state: 'running' })
    await waitFor(() => (hub.connections[0]?.of('jobUpdate').length ?? 0) > 0)
    expect(hub.connections[0]?.of('jobUpdate')[0]?.job.id).toBe(job.id)
    const stored = JSON.parse(readFileSync(join(run.home, 'jobs.json'), 'utf8')) as { id: string }[]
    expect(stored.map((j) => j.id)).toEqual([job.id])
    ws.close()
  })

  test('a job registered before a restart is still listed after the agent restarts', async () => {
    const { hub, run } = await running()
    const log = join(tempDir(), 'build.log')
    writeFileSync(log, 'PASS a\n')
    await waitFor(() => hub.connections[0]?.open === true)
    const first = await openBridge(localEndpoint(run.home), 'tag-a')
    first.ws.send(JSON.stringify({ type: 'job', id: 'x1', op: { kind: 'watch', name: 'matrix', logPath: log, patterns: { done: '^PASS' } } }))
    await waitFor(() => first.received.some((m) => m.type === 'job_result'))
    first.ws.close()
    await run.stop()
    appendFileSync(log, 'PASS b\n')
    const again = await runAgent(hub, { home: run.home })
    cleanups.push(() => again.stop())
    await waitFor(() => hub.connections[1]?.open === true)
    const second = await openBridge(localEndpoint(again.home), 'tag-b')
    second.ws.send(JSON.stringify({ type: 'job', id: 'x2', op: { kind: 'list' } }))
    await waitFor(() => second.received.some((m) => m.type === 'job_result'))
    const listed = agentToBridgeSchema.parse(second.received.find((m) => m.type === 'job_result'))
    if (listed.type !== 'job_result' || !listed.outcome.ok || listed.outcome.data.kind !== 'list') throw new Error('not a list')
    expect(listed.outcome.data.jobs.map((j) => [j.tag, j.done])).toEqual([['tag-a', 1]])
    second.ws.close()
  })

  test('a directory as the log path is answered with job_bad_path and the agent keeps working', async () => {
    const { hub, run } = await running()
    await waitFor(() => hub.connections[0]?.open === true)
    const { ws, received } = await openBridge(localEndpoint(run.home), 'tag-a')
    ws.send(JSON.stringify({ type: 'job', id: 'x1', op: { kind: 'watch', name: 'matrix', logPath: tempDir() } }))
    await waitFor(() => received.some((m) => m.type === 'job_result'))
    const reply = agentToBridgeSchema.parse(received.find((m) => m.type === 'job_result'))
    if (reply.type !== 'job_result' || reply.outcome.ok) throw new Error('expected a refusal')
    expect(reply.outcome.error.code).toBe('job_bad_path')
    ws.send(JSON.stringify({ type: 'job', id: 'x2', op: { kind: 'list' } }))
    await waitFor(() => received.filter((m) => m.type === 'job_result').length === 2)
    ws.close()
  })
})
