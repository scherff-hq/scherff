import { join } from 'node:path'
import pkg from '../package.json'
import { spawnChild } from '../src/acp/spawn'
import { codexEmail, codexModels, codexUsage } from '../src/codex/account'
import { realClock } from '../src/util/clock'
import { errorText } from '../src/util/exec'

const [action, entry = ''] = process.argv.slice(2)
const bun = [process.execPath, '--no-env-file']
const account = { cmd: [...bun, entry], version: pkg.version, spawn: spawnChild, clock: realClock }
const codex = join(entry, '..', '..', '..', '..', '@openai', 'codex', 'bin', 'codex.js')

async function login(): Promise<number> {
  const child = Bun.spawn([...bun, codex, 'login', '--device-auth'], { stdio: ['inherit', 'inherit', 'inherit'] })
  if ((await child.exited) !== 0) {
    console.log('Codex login failed')
    return 1
  }
  const email = await codexEmail(account)
  console.log(email === undefined ? 'Codex login finished' : `Codex login finished for ${email}`)
  return 0
}

async function usage(): Promise<number> {
  console.log(JSON.stringify(await codexUsage(account)))
  return 0
}

async function models(): Promise<number> {
  for (const { id, label } of await codexModels(account)) console.log(`${id}\t${label}`)
  return 0
}

const actions: Record<string, () => Promise<number>> = { login, usage, models }

try {
  const run = actions[action ?? '']
  if (run === undefined) throw new Error('usage: scherff-codex.ts login|usage|models <codex-acp entry>')
  process.exit(await run())
} catch (e) {
  console.error(`Codex ${action ?? ''} failed: ${errorText(e)}`)
  process.exit(1)
}
