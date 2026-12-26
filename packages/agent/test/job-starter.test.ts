import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { JOB_TICKET_TIMEOUT_MS } from '../src/core/job-tickets'
import { JOB_REPLY_TIMEOUT_MS, JOB_START_REPLY_TIMEOUT_MS } from '../src/local/bridge-core'
import { reportUrl } from '../src/jobs/starter'
import { cleanupJobs, JOB_ID, jobDir, jobFile, prepare, reportHub, TOKEN, until } from './support/report-hub'

afterEach(cleanupJobs)

const LONG = 20_000

function fakeSsh(home: string, body: string): void {
  const path = join(home, 'bin', 'ssh')
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" > "$HOME/ssh-args"\n${body}\n`)
  chmodSync(path, 0o755)
}

describe('startJob', () => {
  test('the report address follows the hub address', () => {
    expect(reportUrl('wss://hub.example.com/agent', 'j1')).toBe('https://hub.example.com/agent/job/j1')
    expect(reportUrl('ws://127.0.0.1:1/agent/', 'j1')).toBe('http://127.0.0.1:1/agent/job/j1')
  })

  test(
    'opens a ticket with the name, host, total and silence time',
    async () => {
      const hub = reportHub()
      const run = prepare(hub)
      fakeSsh(run.home, 'exec sh -s')
      const outcome = await run.start({ command: 'true', host: 'me@box', total: 7, silenceMinutes: 5 })
      expect(run.tickets[0]).toEqual({ kind: 'open', name: 'n', host: 'me@box', total: 7, silenceMinutes: 5 })
      expect(outcome).toEqual({ ok: true, data: { kind: 'started', id: JOB_ID, name: 'n', logPath: `~/.scherff-jobs/${JOB_ID}/log`, host: 'me@box' } })
      expect(jobFile(run.home, '../../ssh-args')).toBe('-o\nBatchMode=yes\n-o\nConnectTimeout=10\n--\nme@box\nsh\n-s\n')
      await until(() => hub.last()?.exit === 0)
    },
    LONG,
  )

  test('a failing ssh is job_ssh_failed with its last line and the ticket is stopped', async () => {
    const run = prepare(reportHub())
    fakeSsh(run.home, `cat >/dev/null; echo first >&2; echo "denied ${TOKEN}" >&2; exit 255`)
    const outcome = await run.start({ command: 'true', host: 'box' })
    expect(outcome).toEqual({ ok: false, error: { code: 'job_ssh_failed', detail: 'denied ***' } })
    expect(run.tickets.at(-1)).toEqual({ kind: 'stop', id: JOB_ID, discard: true })
  })

  test('a machine without curl is job_no_curl', async () => {
    const run = prepare(reportHub())
    const bare = join(run.home, 'bare')
    mkdirSync(bare)
    symlinkSync('/bin/sh', join(bare, 'sh'))
    run.session.env = { ...run.session.env, PATH: bare }
    const outcome = await run.start({ command: 'true' })
    expect(outcome).toEqual({ ok: false, error: { code: 'job_no_curl', detail: 'curl is not installed' } })
    expect(existsSync(jobDir(run.home))).toBe(false)
  })

  test('a start that hangs is given up and reported', async () => {
    const run = prepare(reportHub(), '/bin/sh', { timeoutMs: 300 })
    fakeSsh(run.home, 'exec sleep 30')
    const outcome = await run.start({ command: 'true', host: 'box' })
    expect(outcome).toEqual({ ok: false, error: { code: 'job_start_failed', detail: 'the start did not finish in time' } })
    expect(run.tickets.at(-1)).toEqual({ kind: 'stop', id: JOB_ID, discard: true })
  })

  test(
    'the default folder is the session folder and a relative one starts from it',
    async () => {
      const hub = reportHub()
      const run = prepare(hub)
      mkdirSync(join(run.home, 'work'))
      run.session.cwd = join(run.home, 'work')
      await run.start({ command: 'pwd -P > here' })
      await until(() => hub.last()?.exit === 0 && !existsSync(join(jobDir(run.home), 'auth')))
      expect(existsSync(join(run.home, 'work', 'here'))).toBe(true)
      mkdirSync(join(run.home, 'work', 'sub'))
      await run.start({ command: 'touch there', cwd: 'sub' })
      await until(() => existsSync(join(run.home, 'work', 'sub', 'there')))
    },
    LONG,
  )

  test('an unknown session folder is not guessed', async () => {
    const run = prepare(reportHub())
    delete run.session.cwd
    const outcome = await run.start({ command: 'true' })
    expect(outcome).toMatchObject({ ok: false, error: { code: 'job_bad_path' } })
    expect(run.tickets).toEqual([])
  })

  test('a refused ticket is passed on and nothing runs', async () => {
    const run = prepare(reportHub(), '/bin/sh', { ticket: () => Promise.resolve({ ok: false, error: { code: 'hub_offline' } }) })
    expect(await run.start({ command: 'true' })).toEqual({ ok: false, error: { code: 'hub_offline' } })
    expect(existsSync(jobDir(run.home))).toBe(false)
  })

  test('a token that could break out of the script is refused without showing it', async () => {
    const run = prepare(reportHub(), '/bin/sh', {
      ticket: () => Promise.resolve({ ok: true, data: { kind: 'opened', id: JOB_ID, token: 'a\nrm -rf x' } }),
    })
    const outcome = await run.start({ command: 'true' })
    expect(outcome).toMatchObject({ ok: false, error: { code: 'job_start_failed' } })
    expect(JSON.stringify(outcome)).not.toContain('rm -rf')
  })
})

describe('the bridge waits for a start', () => {
  test('long enough for ssh and the first report', () => {
    expect(JOB_START_REPLY_TIMEOUT_MS).toBeGreaterThan(JOB_TICKET_TIMEOUT_MS + 40_000)
    expect(JOB_REPLY_TIMEOUT_MS).toBeGreaterThan(JOB_TICKET_TIMEOUT_MS)
  })
})
