import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanupJobs, fakeBin, jobDir, jobFile, prepare, reportHub, TOKEN, until, type ReportHub, type Run } from './support/report-hub'

afterEach(cleanupJobs)

const SHELLS = ['/bin/sh', '/bin/dash'].filter((shell) => existsSync(shell))
const LONG = 30_000
const FAKE_SSH = `printf '%s\\n' "$*" >> "$HOME/ssh-args"
while [ "$1" = -o ] || [ "$1" = -l ]; do shift 2; done
shift
cd "$HOME/remote" || exit 255
exec sh -c "$*"`
const ODD = `it's a "file" $(touch HACK) ; x`
const SIZES = { 'a b': 300_000, [ODD]: 200_000, c: 1000 }
const SUM = 501_000

const ended = async (hub: ReportHub, run: Run): Promise<void> => {
  await until(() => hub.last()?.exit !== undefined && !existsSync(join(jobDir(run.home), 'auth')))
}

function fill(folder: string): void {
  mkdirSync(folder, { recursive: true })
  for (const [name, size] of Object.entries(SIZES)) writeFileSync(join(folder, name), Buffer.alloc(size, 7))
}

function sizes(folder: string): Record<string, number> {
  return Object.fromEntries(readdirSync(folder).map((name) => [name, statSync(join(folder, name)).size]))
}

function setup(shell: string): { hub: ReportHub; run: Run; home: string } {
  const hub = reportHub()
  const run = prepare(hub, shell)
  mkdirSync(join(run.home, 'remote'))
  fakeBin(run.home, 'ssh', FAKE_SSH)
  return { hub, run, home: run.home }
}

describe.each(SHELLS)('a transfer with %s', (shell) => {
  test(
    'copies three files and reports the bytes up to the total',
    async () => {
      const { hub, run, home } = setup(shell)
      fill(join(home, 'from here'))
      const outcome = await run.start({ transfer: { from: 'from here/', to: join(home, `to "there" $HOME`) } })
      expect(outcome).toMatchObject({ ok: true, data: { kind: 'started' } })
      await ended(hub, run)
      expect(sizes(join(home, `to "there" $HOME`))).toEqual(SIZES)
      expect(hub.last()).toMatchObject({ done: 0, fail: 0, bytes: SUM, total: SUM, exit: 0 })
      expect(existsSync(join(home, 'HACK'))).toBe(false)
    },
    LONG,
  )

  test(
    'a second run after an interrupted copy sends only the rest',
    async () => {
      const { hub, run, home } = setup(shell)
      fill(join(home, 'src'))
      mkdirSync(join(home, 'dst'))
      copyFileSync(join(home, 'src', 'a b'), join(home, 'dst', 'a b'))
      const { atime, mtime } = statSync(join(home, 'src', 'a b'))
      utimesSync(join(home, 'dst', 'a b'), atime, mtime)
      writeFileSync(join(home, 'dst', ODD), Buffer.alloc(50, 7))
      await run.start({ transfer: { from: 'src/', to: 'dst' } })
      await ended(hub, run)
      const rest = SUM - SIZES['a b']
      expect(hub.last()).toMatchObject({ bytes: rest, total: rest, exit: 0 })
      expect(sizes(join(home, 'dst'))).toEqual(SIZES)
    },
    LONG,
  )

  test(
    'a home folder on the side of the machine is found',
    async () => {
      const { hub, run, home } = setup(shell)
      fill(join(home, `in ${ODD}`))
      await run.start({ transfer: { from: `~/in ${ODD}/`, to: '~/out x' } })
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ bytes: SUM, total: SUM, exit: 0 })
      expect(sizes(join(home, 'out x'))).toEqual(SIZES)
      expect(existsSync(join(home, 'HACK'))).toBe(false)
    },
    LONG,
  )

  test(
    'a single file that is already there ends at its full size',
    async () => {
      const { hub, run, home } = setup(shell)
      fill(join(home, 'src'))
      await run.start({ transfer: { from: 'src/c', to: 'c' } })
      await ended(hub, run)
      hub.received.length = 0
      await run.start({ transfer: { from: 'src/c', to: 'c' } })
      await ended(hub, run)
      const { bytes, total, exit } = hub.last() ?? {}
      expect(exit).toBe(0)
      expect(bytes).toBe(total)
    },
    LONG,
  )

  test(
    'nothing to send finishes clean with a total of zero',
    async () => {
      const { hub, run, home } = setup(shell)
      mkdirSync(join(home, 'src'))
      await run.start({ transfer: { from: 'src/', to: 'dst' } })
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ bytes: 0, total: 0, exit: 0 })
    },
    LONG,
  )

  test(
    'a missing source fails with the exit code of rsync',
    async () => {
      const { hub, run, home } = setup(shell)
      await run.start({ transfer: { from: 'nowhere', to: 'dst' } })
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ exit: 23 })
      expect(hub.last()?.total).toBeUndefined()
      expect(jobFile(home, 'log')).toContain('nowhere')
    },
    LONG,
  )

  test(
    'sends to the other side without its shell reading the path',
    async () => {
      const { hub, run, home } = setup(shell)
      fill(join(home, 'src'))
      await run.start({ transfer: { from: 'src/', to: `me@box:in ${ODD}` } })
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ bytes: SUM, total: SUM, exit: 0 })
      expect(sizes(join(home, 'remote', `in ${ODD}`))).toEqual(SIZES)
      expect(existsSync(join(home, 'remote', 'HACK'))).toBe(false)
      expect(readFileSync(join(home, 'ssh-args'), 'utf8')).toMatch(/^-o BatchMode=yes (me@box|-l me box) rsync --server/)
    },
    LONG,
  )

  test(
    'fetches from the other side and knows the total',
    async () => {
      const { hub, run, home } = setup(shell)
      fill(join(home, 'remote', `out ${ODD}`))
      symlinkSync('c', join(home, 'remote', `out ${ODD}`, 'link'))
      await run.start({ transfer: { from: `box:out ${ODD}/`, to: 'got' } })
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ bytes: SUM, total: SUM, exit: 0 })
      expect(statSync(join(home, 'got', ODD)).size).toBe(SIZES[ODD])
      expect(existsSync(join(home, 'remote', 'HACK'))).toBe(false)
    },
    LONG,
  )

  test(
    'a path that starts with a dash is a file and not an option',
    async () => {
      const { hub, run, home } = setup(shell)
      writeFileSync(join(home, '--remove-source-files'), 'abc')
      await run.start({ transfer: { from: '--remove-source-files', to: '-out' } })
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ bytes: 3, total: 3, exit: 0 })
      expect(readFileSync(join(home, '-out'), 'utf8')).toBe('abc')
      expect(existsSync(join(home, '--remove-source-files'))).toBe(true)
    },
    LONG,
  )

  test(
    'reads the numbers of GNU rsync while a file is under way and lets it protect the paths',
    async () => {
      const { hub, run, home } = setup(shell)
      fakeBin(
        home,
        'rsync',
        `case "$*" in
--help) echo ' -s, --protect-args'; exit 0 ;;
*) printf '%s\\n' "$*" >> "$HOME/rsync-args" ;;
esac
case $1 in
-an) printf '>f+++++++++ 94371840\\ncd+++++++++ 4096\\n<f.st...... 1000\\n'; exit 0 ;;
esac
printf 'sending incremental file list\\na\\n          1,000 100%%    0.00kB/s    0:00:00 (xfr#1, to-chk=1/3)\\nb\\n\\r         32,768   0%%    1.00MB/s    0:01:00\\r     31,457,280  33%%   10.00MB/s    0:00:06\\r'
while [ ! -f "$HOME/go" ]; do sleep 1; done
printf '\\r     94,371,840 100%%   10.00MB/s    0:00:09 (xfr#2, to-chk=0/3)\\n'`,
      )
      await run.start({ transfer: { from: 'a b', to: 'box:c d' } })
      await until(() => hub.last()?.bytes === 31_458_280)
      expect(hub.last()?.total).toBe(94_372_840)
      writeFileSync(join(home, 'go'), '')
      await ended(hub, run)
      expect(hub.last()).toMatchObject({ bytes: 94_372_840, total: 94_372_840, exit: 0 })
      expect(jobFile(home, '../../rsync-args')).toContain('-s --partial --progress -- a b box:c d')
      expect(JSON.stringify(run.tickets)).not.toContain(TOKEN)
    },
    LONG,
  )
})

describe('a transfer that cannot be built', () => {
  const refusedBeforeTicket = async (from: string, to: string): Promise<void> => {
    const { run } = setup('/bin/sh')
    const outcome = await run.start({ transfer: { from, to } })
    expect(outcome).toMatchObject({ ok: false, error: { code: 'job_bad_path' } })
    expect(run.tickets).toEqual([])
  }

  test('with a remote machine on both sides', () => refusedBeforeTicket('a:/x', 'b:/y'))
  test('with a host that would be an ssh option', () => refusedBeforeTicket('-oProxyCommand=x:/x', '/y'))
  test('with an rsync daemon address', () => refusedBeforeTicket('rsync://box/mod', '/y'))
  test('with a daemon module', () => refusedBeforeTicket('box::mod', '/y'))
})
