import { mkdirSync } from 'node:fs'
import { loadHubConfig } from './config/hub-config'
import { hubHome } from './config/home'
import { createCore } from './create-core'
import type { Core } from './create-core'
import { loadAdapters, loadPlugins } from './load-modules'

export interface HubIo {
  out(line: string): void
  err(line: string): void
}

export interface HubRun {
  code: number
  core?: Core
}

type Env = Record<string, string | undefined>

const USAGE = ['usage: scherff-hub serve', '       scherff-hub machine add <name>', '       scherff-hub machine list', '       scherff-hub machine revoke <id>']

function usage(io: HubIo): HubRun {
  for (const line of USAGE) io.err(line)
  return { code: 2 }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function machine(core: Core, args: string[], io: HubIo): Promise<HubRun> {
  const [verb, name] = args
  if (verb === 'list' && args.length === 1) {
    for (const m of await core.machines.list()) io.out(`${m.id} ${m.name}`)
    return { code: 0 }
  }
  if (name === undefined || args.length !== 2) return usage(io)
  if (verb === 'add') {
    const issued = await core.machines.add(name)
    io.out(`${issued.id} ${issued.token}`)
    return { code: 0 }
  }
  if (verb !== 'revoke') return usage(io)
  if (await core.machines.revoke(name)) return { code: 0 }
  io.err(`no machine ${name}`)
  return { code: 1 }
}

async function serve(core: Core, home: string, io: HubIo, address: string): Promise<HubRun> {
  const { port } = await core.start()
  io.out(`listening on ${address}:${String(port)} (home ${home})`)
  return { code: 0, core }
}

export async function runHub(argv: string[], env: Env, io: HubIo): Promise<HubRun> {
  const [command, ...rest] = argv
  if (command !== 'serve' && command !== 'machine') return usage(io)
  if (command === 'machine' && rest.length === 0) return usage(io)
  const home = hubHome(env)
  mkdirSync(home, { recursive: true, mode: 0o700 })
  let core: Core | undefined
  try {
    const config = loadHubConfig(home)
    const adapters = command === 'serve' ? await loadAdapters(config.adapters, home) : []
    const plugins = command === 'serve' ? await loadPlugins(config.plugins, home) : []
    core = createCore({ home, config, adapters, plugins })
    if (command === 'serve') return await serve(core, home, io, config.hostname)
    return await machine(core, rest, io)
  } catch (e) {
    io.err(errorText(e))
    await core?.stop()
    return { code: 1 }
  } finally {
    if (command === 'machine') await core?.stop()
  }
}

export async function main(argv: string[] = process.argv.slice(2), env: Env = process.env): Promise<void> {
  const run = await runHub(argv, env, {
    out: (line) => {
      console.log(line)
    },
    err: (line) => {
      console.error(line)
    },
  })
  const { core } = run
  if (core === undefined) {
    process.exit(run.code)
  }
  const shutdown = (): void => {
    void core.stop().finally(() => {
      process.exit(0)
    })
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}
