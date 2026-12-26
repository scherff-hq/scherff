import { existsSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanupJobs, JOB_ID, jobDir, jobFile, prepare, processes, reportHub, TOKEN, until, type ReportHub } from './support/report-hub'

afterEach(cleanupJobs)

const SHELLS = ['/bin/sh', '/bin/dash'].filter((shell) => existsSync(shell))
const LONG = 20_000
const hold = 'while [ ! -f go ]; do sleep 1; done'
const release = (home: string): void => {
  writeFileSync(join(home, 'go'), '')
}
const ended = (hub: ReportHub): Promise<void> => until(() => hub.last()?.exit !== undefined)
const gone = (home: string): Promise<void> => until(() => !existsSync(join(jobDir(home), 'auth')))

describe.each(SHELLS)('the job script with %s', (shell) => {
  test(
    'reports zeros first, then counts, the last NOW line and the exit code',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      const outcome = await run.start({ command: "echo 'DONE a'; echo 'DONE b'; echo 'FAIL c: no'; echo 'NOW first'; echo 'NOW second'; echo xDONE" })
      expect(outcome).toEqual({ ok: true, data: { kind: 'started', id: JOB_ID, name: 'n', logPath: `~/.scherff-jobs/${JOB_ID}/log` } })
      expect(hub.received[0]?.report).toEqual({ done: 0, fail: 0, log: 0 })
      expect(hub.received[0]?.path).toBe(`/agent/job/${JOB_ID}`)
      expect(hub.received[0]?.authorization).toBe(`Bearer ${TOKEN}`)
      await ended(hub)
      expect(hub.last()).toMatchObject({ done: 2, fail: 1, now: 'second', exit: 0 })
      expect(hub.last()?.log).toBe(Buffer.byteLength(jobFile(run.home, 'log')))
      await gone(run.home)
      expect(jobFile(run.home, 'exit')).toBe('0\n')
    },
    LONG,
  )

  test(
    'counts a line written in two halves once',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      await run.start({ command: `printf 'DONE a\\nDO'; ${hold}; printf 'NE b\\n'` })
      await until(() => hub.last()?.log === 9)
      expect(hub.last()?.done).toBe(1)
      release(run.home)
      await ended(hub)
      expect(hub.last()).toMatchObject({ done: 2, fail: 0 })
    },
    LONG,
  )

  test(
    'counts a last line without a newline and passes the exit code on',
    async () => {
      const hub = reportHub()
      await prepare(hub, shell).start({ command: "printf 'DONE a\\nDONE b'; exit 3" })
      await ended(hub)
      expect(hub.last()).toMatchObject({ done: 2, exit: 3 })
    },
    LONG,
  )

  test(
    'runs the command byte for byte',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      const command = "x='a \"b\"'\nprintf '%s\\n' \"$x\" `echo tick` '$HOME' \\\\\ncat <<'EOF'\nDONE \"$x\" `no` \\n\nEOF\necho end"
      await run.start({ command })
      await ended(hub)
      expect(jobFile(run.home, 'command')).toBe(command)
      expect(jobFile(run.home, 'log')).toBe('a "b"\ntick\n$HOME\n\\\nDONE "$x" `no` \\n\nend\n')
      expect(hub.last()?.done).toBe(1)
    },
    LONG,
  )

  test(
    'sends clean NOW text with quotes, backslashes and cut letters',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      await run.start({
        command: `cat <<'EOF'\nNOW "a" 'b' \\n \\\\ $HOME %s=1 çığ\nEOF\n${hold}\nprintf 'NOW x'; i=0; while [ $i -lt 500 ]; do printf 'ç'; i=$((i+1)); done; echo`,
      })
      await until(() => hub.last()?.now !== undefined)
      expect(hub.last()?.now).toBe('"a" \'b\' \\n \\\\ $HOME %s=1 çığ')
      release(run.home)
      await ended(hub)
      expect(hub.last()?.now).toBe(`x${'ç'.repeat(199)}`)
      expect(Buffer.byteLength(hub.received.at(-1)?.body ?? '')).toBeLessThan(1000)
    },
    LONG,
  )

  test(
    'skips over very long lines and still counts each line once',
    async () => {
      const hub = reportHub()
      const long = "head -c 2500000 /dev/zero | tr '\\000' x"
      await prepare(hub, shell).start({ command: `${long}; echo 'DONE no'; printf 'DONE '; ${long}; echo; echo 'DONE b'` })
      await ended(hub)
      expect(hub.last()?.done).toBe(2)
    },
    LONG,
  )

  test(
    'delivers the end report after the hub was down',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      await run.start({ command: `echo 'DONE a'; ${hold}` })
      await hub.down()
      release(run.home)
      await until(() => existsSync(join(jobDir(run.home), 'exit')))
      expect(existsSync(join(jobDir(run.home), 'auth'))).toBe(true)
      hub.up()
      await ended(hub)
      expect(hub.last()).toMatchObject({ done: 1, exit: 0 })
      await gone(run.home)
    },
    LONG,
  )

  test.each([401, 404, 410])(
    'stops reporting after a %d and lets the job finish',
    async (status) => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      await run.start({ command: `${hold}; echo finished` })
      hub.status = status
      await until(() => hub.received.length === 2)
      await Bun.sleep(2500)
      release(run.home)
      await gone(run.home)
      expect(hub.received).toHaveLength(2)
      expect(jobFile(run.home, 'log')).toBe('finished\n')
      expect(jobFile(run.home, 'exit')).toBe('0\n')
    },
    LONG,
  )

  test(
    'keeps the token out of the process list and the folder private',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      await run.start({ command: `umask; touch made; ${hold}` })
      await until(() => existsSync(join(run.home, 'made')))
      expect(processes(run.home).length).toBeGreaterThan(0)
      expect(processes(TOKEN)).toEqual([])
      expect(statSync(jobDir(run.home)).mode & 0o777).toBe(0o700)
      expect(statSync(join(run.home, '.scherff-jobs')).mode & 0o777).toBe(0o700)
      for (const name of ['command', 'auth', 'run', 'log']) expect(statSync(join(jobDir(run.home), name)).mode & 0o777).toBe(0o600)
      expect(statSync(join(run.home, 'made')).mode & 0o777).toBe(0o666 & ~Number.parseInt(Bun.spawnSync(['sh', '-c', 'umask']).stdout.toString(), 8))
      release(run.home)
      await gone(run.home)
    },
    LONG,
  )

  test(
    'leaves no folder when the hub does not accept the first report',
    async () => {
      const hub = reportHub()
      hub.status = 401
      const run = prepare(hub, shell)
      const outcome = await run.start({ command: 'touch ran' })
      expect(outcome).toMatchObject({ ok: false, error: { code: 'job_hub_unreachable' } })
      expect(JSON.stringify(outcome)).not.toContain(TOKEN)
      expect(existsSync(jobDir(run.home))).toBe(false)
      expect(existsSync(join(run.home, 'ran'))).toBe(false)
      expect(run.tickets.at(-1)).toEqual({ kind: 'stop', id: JOB_ID, discard: true })
    },
    LONG,
  )

  test(
    'says why when the hub cannot be reached at all',
    async () => {
      const hub = reportHub()
      await hub.down()
      const outcome = await prepare(hub, shell).start({ command: 'true' })
      expect(outcome).toMatchObject({ ok: false, error: { code: 'job_hub_unreachable' } })
      expect(outcome.ok ? '' : outcome.error.detail).toMatch(/curl/)
    },
    LONG,
  )

  test(
    'refuses a folder that does not exist',
    async () => {
      const hub = reportHub()
      const run = prepare(hub, shell)
      const outcome = await run.start({ command: 'true', cwd: '/nowhere/at/all' })
      expect(outcome).toMatchObject({ ok: false, error: { code: 'job_bad_path' } })
      expect(existsSync(jobDir(run.home))).toBe(false)
    },
    LONG,
  )
})
