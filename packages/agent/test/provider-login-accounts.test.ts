import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExecOptions } from '../src/index'
import { withAcp, type AcpRig, type AcpRigOptions } from './support/acp-agent'
import { waitUntil } from './support/acp'
import { agentExec } from './support/agent-run'
import { privateTmux, tmuxAvailable } from './support/tmux'

const tmux = privateTmux()

const FAKE = join(import.meta.dir, 'support', 'fake-login.ts')
const GOOD = 'GOOD-CODE'

beforeAll(async () => {
  if (tmuxAvailable) await tmux.start()
})

afterAll(async () => {
  await tmux.dispose()
})

const exec = (cmd: string[], options?: ExecOptions) => (cmd[0] === 'tmux' ? tmux.exec(cmd) : agentExec(cmd, options))

const loginBlock = (script: object = {}, over: Record<string, unknown> = {}) => ({
  cmd: [process.execPath, FAKE],
  env: { FAKE_LOGIN: JSON.stringify(script) },
  urlPattern: 'https://accounts\\.google\\.com/\\S+',
  codePrompt: 'Enter the authorization code:',
  successPattern: 'Authentication successful',
  failPattern: 'Error: .*',
  timeoutMs: 20_000,
  ...over,
})

const panes = async (): Promise<string[]> => {
  const listed = await tmux.exec(['tmux', 'list-sessions', '-F', '#{session_name}'])
  return listed.out.split('\n').filter((name) => name.startsWith(`${tmux.prefix}plogin-`))
}

const prompts = (rig: AcpRig) => rig.conn.of('loginPrompt')
const results = (rig: AcpRig) => rig.conn.of('loginResult')

const finished = async (rig: AcpRig) => {
  await waitUntil(() => results(rig).length === 1)
  return results(rig)[0]
}

const plain = (script: object = {}): AcpRigOptions => ({
  provider: { login: loginBlock(script) },
  config: { tmuxPrefix: tmux.prefix },
  runtime: { exec, loginPollMs: 25 },
})

describe.skipIf(!tmuxAvailable)('provider login for accounts', () => {
  const EMAIL = { emailPattern: 'Logged in as (\\S+?)\\.?\\s*$' }
  const SEEDED = 'c0c0c0c0'
  const securityCalls: { cmd: string[]; home: string | undefined }[] = []

  const security = (cmd: string[], opts?: ExecOptions) => {
    securityCalls.push({ cmd, home: opts?.env?.HOME })
    return Promise.resolve({ code: 0, out: '' })
  }
  const accountsExec = (cmd: string[], opts?: ExecOptions) => (cmd[0] === 'gh' ? Promise.resolve({ code: 0, out: 'tok-123\n' }) : exec(cmd, opts))

  const failingExec = (cmd: string[], opts?: ExecOptions) => (cmd[0] === 'gh' ? Promise.resolve({ code: 1, out: '' }) : exec(cmd, opts))

  const accountOptions = (script: object = {}, over: Record<string, unknown> = {}, accounts: object[] = []): AcpRigOptions => ({
    provider: {
      login: loginBlock(script, { ...EMAIL, ...over }),
      accounts: { isolation: 'home', private: ['.gemini'], envFrom: { GH_TOKEN: ['gh', 'auth', 'token'] } },
    },
    config: { tmuxPrefix: tmux.prefix, accounts },
    rawConfig: true,
    runtime: { exec: accountsExec, loginPollMs: 25, security, platform: 'darwin' },
  })

  const folders = (rig: AcpRig): string[] => (existsSync(join(rig.run.home, 'accounts')) ? readdirSync(join(rig.run.home, 'accounts')) : [])
  const saved = (rig: AcpRig): unknown[] => (JSON.parse(readFileSync(join(rig.run.home, 'agent.json'), 'utf8')) as { accounts: unknown[] }).accounts
  const paneEnv = async (name: string): Promise<string> =>
    (await tmux.exec(['tmux', 'show-environment', '-t', `=${tmux.prefix}plogin-gemini`, name])).out.trim()

  const begin = async (rig: AcpRig, args: object): Promise<void> => {
    expect((await rig.command('providerLogin', { provider: 'gemini', ...args })).ok).toBe(true)
    await waitUntil(() => prompts(rig).length === 1)
  }

  test('adding an account logs in under its own home and saves the e-mail', async () => {
    securityCalls.length = 0
    await withAcp({}, accountOptions({ email: 'b@example.com' }), async (rig) => {
      await begin(rig, { add: true })
      const [id] = folders(rig)
      expect(folders(rig)).toHaveLength(1)
      const home = join(rig.run.home, 'accounts', id ?? '', 'home')
      expect(await paneEnv('HOME')).toBe(`HOME=${home}`)
      expect(await paneEnv('GH_TOKEN')).not.toContain('tok-123')
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: true, email: 'b@example.com', accountId: id })
      expect(saved(rig)).toContainEqual({ id, provider: 'gemini', email: 'b@example.com' })
      expect(securityCalls.length).toBeGreaterThan(0)
      expect(securityCalls.every((c) => c.home === home)).toBe(true)
      expect(await panes()).toEqual([])
    })
  })

  test('the login pane command line carries HOME but no envFrom value', async () => {
    const argvs: string[][] = []
    const recording = (cmd: string[], opts?: ExecOptions) => {
      argvs.push(cmd)
      return accountsExec(cmd, opts)
    }
    await withAcp(
      {},
      { ...accountOptions({ email: 'b@example.com' }), runtime: { exec: recording, loginPollMs: 25, security, platform: 'darwin' } },
      async (rig) => {
        await begin(rig, { add: true })
        const created = argvs.find((cmd) => cmd[0] === 'tmux' && cmd.includes('new-session'))
        expect(created?.some((arg) => arg.startsWith('HOME='))).toBe(true)
        expect(argvs.flat().some((arg) => arg.includes('tok-123'))).toBe(false)
      },
    )
  })

  test('a duplicate e-mail removes the new folder and keeps the old account', async () => {
    const seeded = [{ id: SEEDED, provider: 'gemini', email: 'B@example.com' }]
    await withAcp({}, accountOptions({ email: 'b@example.com' }, {}, seeded), async (rig) => {
      await begin(rig, { add: true })
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: false, code: 'duplicate', email: 'b@example.com' })
      expect(folders(rig)).toEqual([])
      expect(saved(rig)).toEqual(seeded)
    })
  })

  test('an add that finds no e-mail is discarded', async () => {
    await withAcp({}, accountOptions({}, {}), async (rig) => {
      await begin(rig, { add: true })
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      const result = await finished(rig)
      expect(result).toMatchObject({ type: 'loginResult', ok: false })
      expect(result).not.toHaveProperty('accountId')
      expect(folders(rig)).toEqual([])
      expect(saved(rig)).toEqual([])
    })
  })

  test('a timed-out add leaves no folder', async () => {
    await withAcp({}, accountOptions({ noUrl: true }, { timeoutMs: 700 }), async (rig) => {
      expect((await rig.command('providerLogin', { provider: 'gemini', add: true })).ok).toBe(true)
      expect(await finished(rig)).toMatchObject({ ok: false })
      expect(folders(rig)).toEqual([])
    })
  })

  test('stopping the agent during an add leaves no folder', async () => {
    await withAcp({}, accountOptions({ code: GOOD }), async (rig) => {
      await begin(rig, { add: true })
      expect(folders(rig)).toHaveLength(1)
      await rig.run.stop()
      expect(folders(rig)).toEqual([])
    })
  })

  test('logging in an existing account runs under its home and updates its e-mail', async () => {
    const seeded = [{ id: SEEDED, provider: 'gemini', email: 'old@example.com' }]
    await withAcp({}, accountOptions({ email: 'b@example.com' }, {}, seeded), async (rig) => {
      mkdirSync(join(rig.run.home, 'accounts', SEEDED), { recursive: true })
      writeFileSync(join(rig.run.home, 'accounts', SEEDED, 'keychain.pass'), 'pw', { mode: 0o600 })
      await begin(rig, { accountId: SEEDED })
      expect(await paneEnv('HOME')).toBe(`HOME=${join(rig.run.home, 'accounts', SEEDED, 'home')}`)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: true, email: 'b@example.com', accountId: SEEDED })
      expect(saved(rig)).toEqual([{ id: SEEDED, provider: 'gemini', email: 'b@example.com' }])
    })
  })

  test('an unknown account id and a provider without accounts are refused and open no pane', async () => {
    await withAcp({}, accountOptions({ code: GOOD }), async (rig) => {
      expect(await rig.command('providerLogin', { provider: 'gemini', accountId: 'ffffffff' })).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      expect(await panes()).toEqual([])
      expect(folders(rig)).toEqual([])
    })
    await withAcp({}, plain({ code: GOOD }), async (rig) => {
      expect(await rig.command('providerLogin', { provider: 'gemini', add: true })).toMatchObject({ ok: false, error: { code: 'provider_failed' } })
      expect(await panes()).toEqual([])
    })
  })

  test('a login does not run the envFrom command, so a failing one does not refuse it', async () => {
    await withAcp({}, { ...accountOptions({ code: GOOD }), runtime: { exec: failingExec, loginPollMs: 25, security, platform: 'darwin' } }, async (rig) => {
      await begin(rig, { add: true })
      expect(folders(rig)).toHaveLength(1)
    })
  })
})
