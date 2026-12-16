#!/usr/bin/env bun
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fetchHubState } from '@scherff/agent'
import { runCli } from '../src/cli'

const HUB_QUERY_TIMEOUT_MS = 1000

const code = await runCli(process.argv.slice(2), {
  env: process.env,
  platform: process.platform,
  home: homedir(),
  uid: process.getuid?.() ?? 0,
  root: join(import.meta.dir, '..', '..', '..'),
  bun: Bun.which('bun') ?? process.execPath,
  io: {
    out: (line) => {
      console.log(line)
    },
    err: (line) => {
      console.error(line)
    },
  },
  run: (argv, quiet) => Bun.spawnSync(argv, { stdio: ['inherit', quiet ? 'ignore' : 'inherit', quiet ? 'ignore' : 'inherit'] }).exitCode,
  which: (name) => Bun.which(name),
  hubState: (socketPath) => fetchHubState(socketPath, HUB_QUERY_TIMEOUT_MS),
})
process.exit(code)
