import { join } from 'node:path'
import { supportedPlatform } from './host'
import type { Host } from './host'
import { planService, servicePath } from './service'
import type { ServicePlan, Target } from './service'

export interface DataDir {
  dir: string
  env: Record<string, string>
}

export function dataDirOf(host: Host, target: Target): DataDir {
  const name = target === 'agent' ? 'SCHERFF_DIR' : 'SCHERFF_HUB_DIR'
  const override = host.env[name]
  const custom = override !== undefined && override !== ''
  const dir = custom ? override : join(host.home, target === 'agent' ? '.scherff' : '.scherff-hub')
  return { dir, env: custom ? { [name]: override } : {} }
}

export function planFor(host: Host, target: Target, label?: string): ServicePlan | undefined {
  const platform = supportedPlatform(host)
  if (platform === undefined) return undefined
  const { dir, env } = dataDirOf(host, target)
  return planService({
    target,
    platform,
    home: host.home,
    uid: host.uid,
    root: host.root,
    bun: host.bun,
    path: servicePath(host.env.PATH ?? '', host.bun, host.home),
    dataDir: dir,
    dataEnv: env,
    ...(label === undefined ? {} : { label }),
  })
}
