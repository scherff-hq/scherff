import type { JobSnapshot } from '@scherff/protocol'
import { jobsConfigSchema } from '../../src/config/hub-config'
import type { JobsConfig } from '../../src/config/hub-config'
import { createJobs } from '../../src/jobs/create-jobs'
import type { Jobs } from '../../src/jobs/create-jobs'
import { controlRig, live } from '../control/support'
import type { ControlRig } from '../control/support'
import { manualClock } from '../input/support'
import type { ManualClock } from '../input/support'
import { until } from '../support/helpers'
import type { StoreEnv } from '../support/stores'

export interface JobRig extends ControlRig {
  clock: ManualClock
  jobs: Jobs
  config: JobsConfig
  restart(): Promise<Jobs>
}

export const SECOND = 1000
export const MINUTE = 60 * SECOND

async function jobRig(env: StoreEnv, config: Partial<JobsConfig> = {}): Promise<JobRig> {
  const clock = manualClock()
  const r = await controlRig(env, { clock })
  const parsed = jobsConfigSchema.parse(config)
  const build = (): Jobs =>
    createJobs({
      store: r.store,
      directory: r.directory,
      links: r.links,
      chat: r.control.chat,
      dashboard: r.control.dashboard,
      clock,
      config: parsed,
      machines: () => Promise.resolve(r.machines),
      log: () => (e) => r.logged.push(e),
    })
  const rig: JobRig = {
    ...r,
    clock,
    config: parsed,
    jobs: build(),
    restart() {
      rig.jobs.stop()
      rig.jobs = build()
      rig.jobs.attach()
      return Promise.resolve(rig.jobs)
    },
  }
  return rig
}

export async function ready(env: StoreEnv, config: Partial<JobsConfig> = {}): Promise<JobRig> {
  const r = await jobRig(env, config)
  await r.up('mac', { sessions: [live('t1')] })
  r.jobs.attach()
  return r
}

export function snapshot(over: Partial<JobSnapshot> = {}): JobSnapshot {
  return {
    id: 'j1',
    tag: 't1',
    name: 'matrix',
    state: 'running',
    done: 0,
    fail: 0,
    diff: 0,
    total: 23,
    logPath: '/w/build.log',
    silent: false,
    startedAt: 1,
    activityAt: 1,
    updatedAt: 1,
    ...over,
  }
}

let stamp = 0

export function send(r: JobRig, over: Partial<JobSnapshot> = {}, machine = 'mac'): JobSnapshot {
  stamp += 1
  const job = snapshot({ updatedAt: stamp, ...over })
  r.agents[machine]?.send({ type: 'jobUpdate', job } as never)
  return job
}

export async function report(r: JobRig, over: Partial<JobSnapshot> = {}, machine = 'mac'): Promise<void> {
  const job = send(r, over, machine)
  const key = `${machine}/${job.id}`
  await until(async () => ((await r.store.kv('jobs').get(key)) as { job: JobSnapshot } | undefined)?.job.updatedAt === job.updatedAt)
  await r.jobs.settled()
}

export async function noticesOf(r: JobRig, code: string) {
  return (await r.control_()).filter((m) => m.blocks.some((b) => b.type === 'notice' && b.code === code))
}

export const codes = async (r: JobRig): Promise<string[]> => (await r.notices()).map((n) => n.code).filter((c) => c.startsWith('job_'))
