import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { parseOptions } from './options'
import type { WebOptions } from './options'
import { issueLoginLink } from './server/auth/login-links'
import { revokeAllDevices } from './server/auth/devices'
import { dropPairCodes, issuePairLink } from './server/auth/pair-routes'
import { revokeAllSessions, setPassword } from './server/auth/password'

export interface CliIo {
  out(line: string): void
  err(line: string): void
  readStdin(): Promise<string>
}

const USAGE = [
  'usage: scherff-web password   (reads the new password from stdin)',
  '       scherff-web login-link',
  '       scherff-web pair-link',
  '       scherff-web revoke',
]
const hubConfig = z.object({ adapters: z.array(z.object({ module: z.string(), options: z.unknown().optional() })).default([]) })

function hubHome(env: Record<string, string | undefined>): string {
  const override = env.SCHERFF_HUB_DIR
  return override !== undefined && override !== '' ? override : join(homedir(), '.scherff-hub')
}

function webOptions(home: string): WebOptions {
  const file = join(home, 'hub.json')
  const config = hubConfig.parse(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {})
  const entry = config.adapters.find((adapter) => adapter.module.endsWith('adapter-web'))
  if (entry === undefined) throw new Error(`No adapter-web entry in ${file}`)
  return parseOptions(entry.options ?? {})
}

function dataDirOf(home: string): string {
  const dir = join(home, 'adapters', 'web')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function runCli(args: string[], env: Record<string, string | undefined>, io: CliIo): Promise<number> {
  const [command] = args
  if (args.length !== 1 || (command !== 'password' && command !== 'login-link' && command !== 'pair-link' && command !== 'revoke')) {
    for (const line of USAGE) io.err(line)
    return 2
  }
  const home = hubHome(env)
  try {
    if (command === 'password') {
      const plain = (await io.readStdin()).replace(/\r?\n$/, '')
      await setPassword(dataDirOf(home), plain)
      dropPairCodes(dataDirOf(home))
      io.out('Password set; every web session is signed out')
      return 0
    }
    if (command === 'revoke') {
      revokeAllSessions(dataDirOf(home))
      dropPairCodes(dataDirOf(home))
      revokeAllDevices(dataDirOf(home))
      io.out('Every web session and every paired device is signed out')
      return 0
    }
    const options = webOptions(home)
    if (command === 'pair-link') {
      io.out(issuePairLink(dataDirOf(home), options.publicOrigin, options.basePath).link)
      return 0
    }
    io.out(issueLoginLink(dataDirOf(home), options.publicOrigin, options.basePath))
    return 0
  } catch (error) {
    io.err(message(error))
    return 1
  }
}
