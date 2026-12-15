import { parseArgs } from './args'
import { HUB_INIT_USAGE, PAIR_USAGE, hubInit, pair, status } from './commands'
import { supportedPlatform } from './host'
import type { Host } from './host'
import { install, uninstall } from './install'

const USAGE = [
  PAIR_USAGE,
  '       scherff install <agent|hub> [--dry-run] [--label <name>]',
  '       scherff uninstall <agent|hub> [--dry-run] [--label <name>]',
  `       ${HUB_INIT_USAGE.slice('usage: '.length)}`,
  '       scherff status',
]

export async function runCli(args: string[], host: Host): Promise<number> {
  const parsed = parseArgs(args)
  const [command, second] = parsed.words
  if (supportedPlatform(host) === undefined) return 1
  if (command === 'pair') return pair(host, parsed)
  if (command === 'install') return install(host, parsed)
  if (command === 'uninstall') return uninstall(host, parsed)
  if (command === 'status') return await status(host)
  if (command === 'hub' && second === 'init') return hubInit(host, parsed)
  for (const line of USAGE) host.io.err(line)
  return 2
}
