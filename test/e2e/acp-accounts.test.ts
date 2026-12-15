import { afterAll, beforeAll, expect, setDefaultTimeout } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Exec, ExecOptions } from '@scherff/agent'
import type { DashboardState } from '@scherff/sdk'
import { waitFor } from '../../packages/adapter-telegram/test/support/fake-bot'
import { waitUntil } from '../../packages/agent/test/support/acp'
import { privateTmux, tmuxAvailable, tmuxRequired } from '../../packages/agent/test/support/tmux'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { sentWith, withGemini } from './acp-support'
import type { Gem } from './acp-support'

setDefaultTimeout(30_000)

const tmux = privateTmux()
const FAKE = join(import.meta.dir, '../../packages/agent/test/support/fake-login.ts')
const AGY_USAGE = readFileSync(new URL('../../packages/agent/test/fixtures/agy-usage.json', import.meta.url), 'utf8')
const CODE = 'GOOD-CODE-4711'
const EMAIL = 'b@example.com'

beforeAll(async () => {
  if (tmuxAvailable) await tmux.start()
})

afterAll(async () => {
  await tmux.dispose()
})

const routed =
  (fake: Exec): Exec =>
  (cmd, options) =>
    cmd[0] === 'tmux' && cmd.some((part) => part.includes('plogin-')) ? tmux.exec(cmd, options) : fake(cmd, options)

const securityCalls: { cmd: string[]; home: string | undefined }[] = []
const probeHomes: (string | undefined)[] = []

const security: Exec = (cmd, options?: ExecOptions) => {
  securityCalls.push({ cmd, home: options?.env?.HOME })
  return Promise.resolve({ code: 0, out: '' })
}

const probe: Exec = (cmd, options?: ExecOptions) => {
  probeHomes.push(options?.env?.HOME)
  return Promise.resolve(cmd[0] === 'agy' ? { code: 0, out: AGY_USAGE } : { code: 1, out: '' })
}

const provider = {
  login: {
    cmd: [process.execPath, FAKE],
    env: { FAKE_LOGIN: JSON.stringify({ code: CODE, email: EMAIL }) },
    urlPattern: 'https://accounts\\.google\\.com/\\S+',
    codePrompt: 'Enter the authorization code:',
    successPattern: 'Authentication successful',
    failPattern: 'Error: .*',
    emailPattern: 'Logged in as (\\S+?)\\.?\\s*$',
    timeoutMs: 20_000,
  },
  usage: { cmd: ['agy', 'usage', '--json'], format: 'antigravity' },
  accounts: { isolation: 'home', private: ['.gemini'] },
}

const options = { provider, exec: routed, savedConfig: true, runtime: { loginPollMs: 25, security, acpUsageExec: probe, platform: 'darwin' as const } }

const dashboardOf = async (gem: Gem): Promise<DashboardState> => {
  const state = await gem.w.adapter.ctx?.dashboard()
  if (state === undefined) throw new Error('no dashboard')
  return state
}

const rowLabels = async (gem: Gem): Promise<string[]> => (await dashboardOf(gem)).machines[0]?.accounts.gemini?.map((a) => a.label) ?? []

const accountIdOf = async (gem: Gem, label: string): Promise<string> => {
  const id = (await dashboardOf(gem)).machines[0]?.accounts.gemini?.find((a) => a.label === label)?.id
  if (id === undefined) throw new Error(`no account ${label}`)
  return id
}

const machineOf = (gem: Gem): string => gem.rig.config.machineId

async function addAccount(gem: Gem): Promise<void> {
  const machineId = machineOf(gem)
  expect(await gem.w.act({ type: 'provider.login', machineId, provider: 'gemini', add: true })).toEqual({ ok: true })
  await waitFor(() => sentWith(gem.bot, 'Login link') !== undefined, 'the login link card', 8000)
  expect(await gem.w.act({ type: 'provider.loginCode', machineId, provider: 'gemini', code: CODE })).toEqual({ ok: true })
  await until(async () => (await rowLabels(gem)).includes(EMAIL))
}

const lastHome = (gem: Gem): string | undefined => gem.spawned.at(-1)?.env?.HOME

if (tmuxAvailable || tmuxRequired) {
  eachStore('add an account, start on it, switch to default, remove it', async (env) => {
    securityCalls.length = 0
    probeHomes.length = 0
    await withGemini(env, {}, options, async (gem) => {
      await until(async () => (await rowLabels(gem)).includes('default'))
      await addAccount(gem)
      expect(await rowLabels(gem)).toEqual(['default', EMAIL])
      const accountId = await accountIdOf(gem, EMAIL)
      const accountHome = join(gem.rig.home, 'accounts', accountId, 'home')
      await until(() => probeHomes.includes(accountHome))

      expect(await gem.w.act({ type: 'session.start', machineId: machineOf(gem), cwd: gem.cwd, provider: 'gemini', accountId })).toEqual({ ok: true })
      const conversation = await gem.conversationOf('fake-session-1')
      await until(async () => (await dashboardOf(gem)).sessions.some((s) => s.conversationId === conversation.id))
      expect(lastHome(gem)).toBe(accountHome)
      expect(gem.fake.requests('session/new')).toHaveLength(1)

      expect(await gem.w.act({ type: 'session.switchAccount', conversationId: conversation.id, accountId: 'default' })).toEqual({ ok: true })
      await waitUntil(() => gem.fake.requests('session/load').length === 1)
      expect(lastHome(gem)).toBeUndefined()
      await until(async () => (await dashboardOf(gem)).sessions.some((s) => s.conversationId === conversation.id && s.account === 'default'))

      await until(async () => (await gem.w.act({ type: 'account.remove', machineId: machineOf(gem), provider: 'gemini', accountId, confirm: true })).ok)
      await until(async () => (await rowLabels(gem)).length === 1)
      expect(await rowLabels(gem)).toEqual(['default'])
      expect(securityCalls.length).toBeGreaterThan(0)
      expect(securityCalls.every((call) => call.home !== undefined && call.home !== gem.rig.userHome)).toBe(true)
    })
  })
}
