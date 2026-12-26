import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseJobReport, type JobOp, type JobReport, type JobTicketOp } from '@scherff/protocol'
import { startJob, type StartSession } from '../../src/jobs/starter'

export const TOKEN = 'tok_SECRET-1234567890abcdef'
export const JOB_ID = '00000000-aaaa-bbbb-cccc-000000000001'

export interface Received {
  path: string
  authorization: string | null
  body: string
  report: JobReport | undefined
}

export interface ReportHub {
  url: string
  received: Received[]
  status: number
  down(): Promise<void>
  up(): void
  last(): JobReport | undefined
}

const homes: string[] = []
const hubs: ReportHub[] = []

export function reportHub(): ReportHub {
  let server: ReturnType<typeof Bun.serve> | undefined
  let port = 0
  const hub: ReportHub = {
    url: '',
    received: [],
    status: 204,
    down: async () => {
      await server?.stop(true)
      server = undefined
    },
    up: () => {
      server = Bun.serve({
        port,
        hostname: '127.0.0.1',
        fetch: async (req) => {
          const body = await req.text()
          hub.received.push({ path: new URL(req.url).pathname, authorization: req.headers.get('authorization'), body, report: parseJobReport(body) })
          return new Response(null, { status: hub.status })
        },
      })
      port = server.port ?? 0
      hub.url = `ws://127.0.0.1:${String(port)}/agent`
    },
    last: () => hub.received.at(-1)?.report,
  }
  hub.up()
  hubs.push(hub)
  return hub
}

export function jobHome(shell: string): { home: string; env: Record<string, string | undefined> } {
  const home = mkdtempSync(join(tmpdir(), 'scherff-job-'))
  homes.push(home)
  const bin = join(home, 'bin')
  mkdirSync(bin)
  if (shell !== '/bin/sh') symlinkSync(shell, join(bin, 'sh'))
  return { home, env: { ...process.env, HOME: home, SHELL: shell, PATH: `${bin}:${process.env.PATH ?? ''}` } }
}

export const jobDir = (home: string): string => join(home, '.scherff-jobs', JOB_ID)
export const jobFile = (home: string, name: string): string => readFileSync(join(jobDir(home), name), 'utf8')

export interface Run {
  home: string
  tickets: JobTicketOp[]
  session: StartSession
  start(op: Partial<Extract<JobOp, { kind: 'start' }>>): ReturnType<typeof startJob>
}

export function prepare(hub: ReportHub, shell = '/bin/sh', over: Partial<StartSession> = {}): Run {
  const { home, env } = jobHome(shell)
  const tickets: JobTicketOp[] = []
  const session: StartSession = {
    cwd: home,
    hubUrl: hub.url,
    env,
    pace: { report: 1, slow: 1, slowAfter: 600, giveUp: 600 },
    ticket: (op) => {
      tickets.push(op)
      return Promise.resolve({ ok: true, data: { kind: 'opened', id: JOB_ID, token: TOKEN } })
    },
    ...over,
  }
  return { home, tickets, session, start: (op) => startJob({ kind: 'start', name: 'n', ...op }, session) }
}

export function processes(match: string): { pgid: number; line: string }[] {
  const out = Bun.spawnSync(['ps', '-axww', '-o', 'pgid=,command=']).stdout.toString()
  return out
    .split('\n')
    .filter((line) => line.includes(match))
    .map((line) => ({ pgid: Number.parseInt(line.trim(), 10), line }))
}

export async function cleanupJobs(): Promise<void> {
  for (const home of homes.splice(0)) {
    for (const { pgid } of processes(home)) {
      try {
        process.kill(-pgid, 'SIGKILL')
      } catch {
        continue
      }
    }
    rmSync(home, { recursive: true, force: true })
  }
  for (const hub of hubs.splice(0)) await hub.down()
}

export async function until(fn: () => boolean, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!fn() && Date.now() < deadline) await Bun.sleep(20)
  if (!fn()) throw new Error('condition not reached')
}

export function fakeBin(home: string, name: string, body: string): void {
  const path = join(home, 'bin', name)
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
}
