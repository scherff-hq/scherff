import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentToHub } from '@scherff/protocol'
import { ProviderLogins } from '../src/acp/login'
import { providerConfigSchema, realClock, type ExecOptions } from '../src/index'
import { withAcp, type AcpRig, type AcpRigOptions } from './support/acp-agent'
import { waitUntil } from './support/acp'
import { agentExec } from './support/agent-run'
import { privateTmux, tmuxAvailable } from './support/tmux'

const tmux = privateTmux()

const FAKE = join(import.meta.dir, 'support', 'fake-login.ts')
const GOOD = 'GOOD-CODE'
const WRONG = 'WRONG-9f3a7c'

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

const options = (script: object = {}, over: Record<string, unknown> = {}): AcpRigOptions => ({
  provider: { login: loginBlock(script, over) },
  config: { tmuxPrefix: tmux.prefix },
  runtime: { exec, loginPollMs: 25 },
})

const panes = async (): Promise<string[]> => {
  const listed = await tmux.exec(['tmux', 'list-sessions', '-F', '#{session_name}'])
  return listed.out.split('\n').filter((name) => name.startsWith(`${tmux.prefix}plogin-`))
}

const prompts = (rig: AcpRig) => rig.conn.of('loginPrompt')
const results = (rig: AcpRig) => rig.conn.of('loginResult')

const begin = async (rig: AcpRig): Promise<void> => {
  const reply = await rig.command('providerLogin', { provider: 'gemini' })
  expect(reply.ok).toBe(true)
  await waitUntil(() => prompts(rig).length === 1)
}

const finished = async (rig: AcpRig) => {
  await waitUntil(() => results(rig).length === 1)
  return results(rig)[0]
}

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })

const leaks = (rig: AcpRig, secret: string): string[] => {
  const found = files(rig.run.home).filter((path) => {
    try {
      return readFileSync(path, 'utf8').includes(secret)
    } catch {
      return false
    }
  })
  if (JSON.stringify(rig.conn.received).includes(secret)) found.push('hub messages')
  return found
}

const answerEnter = { pattern: 'How would you like to authenticate', keys: ['Enter'] }
const geminiLogin = {
  answers: [answerEnter],
  successPattern: 'Type your message or @path',
  failPattern: 'Failed to authenticate|Authorization code is required',
}

describe.skipIf(!tmuxAvailable)('provider login', () => {
  test('a login that shows a one-time code sends link and code together and finishes by itself', async () => {
    const device = {
      urlPattern: 'https://auth\\.example\\.com/device',
      codePrompt: undefined,
      userCodePattern: '\\b([A-Z0-9]{4}-[A-Z0-9]{5})\\b',
      successPattern: 'Codex login finished',
      emailPattern: 'Codex login finished for (\\S+)',
    }
    await withAcp({}, { ...options({ device: true, email: 'me@example.com' }, device), rawConfig: true }, async (rig) => {
      await begin(rig)
      expect(prompts(rig)[0]).toEqual({ type: 'loginPrompt', provider: 'gemini', url: 'https://auth.example.com/device', userCode: 'ABCD-12345' })
      expect(await finished(rig)).toMatchObject({ ok: true, email: 'me@example.com' })
    })
  })

  test('a method dialog is answered once and the link after it is found, not the terms link', async () => {
    await withAcp({}, options({ methodDialog: true, placeholder: true }, geminiLogin), async (rig) => {
      await begin(rig)
      expect(prompts(rig)[0]?.url).toStartWith('https://accounts.google.com/o/oauth2/v2/auth?client_id=fake')
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: true })
      expect(await panes()).toEqual([])
    })
  })

  test('a wrong code that makes the provider retry fails with the provider failure line', async () => {
    await withAcp({}, options({ methodDialog: true, retryOnWrong: true }, geminiLogin), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: WRONG })
      const result = await finished(rig)
      expect(result).toMatchObject({ ok: false })
      expect(result?.reason).toContain('Failed to authenticate')
      expect(result?.reason).not.toContain(WRONG)
    })
  })

  test('a first screen no answer covers fails after the first screen wait with its last line', async () => {
    const started = Date.now()
    await withAcp({}, options({ methodDialog: true }, { firstScreenTimeoutMs: 700 }), async (rig) => {
      expect((await rig.command('providerLogin', { provider: 'gemini' })).ok).toBe(true)
      const result = await finished(rig)
      expect(result).toMatchObject({ ok: false, reason: 'Terms of Service: https://geminicli.com/docs/resources/tos-privacy/' })
      expect(Date.now() - started).toBeLessThan(10_000)
      expect(prompts(rig)).toEqual([])
      expect(await panes()).toEqual([])
    })
  })

  test('the first screen wait stops once an answer matched', async () => {
    await withAcp({}, options({ methodDialog: true, urlDelayMs: 1500 }, { ...geminiLogin, firstScreenTimeoutMs: 600 }), async (rig) => {
      await begin(rig)
      expect(results(rig)).toEqual([])
    })
  })

  test('a login that is still looking for the link starts a fresh pane instead of waiting on the old one', async () => {
    await withAcp({}, options({ noUrl: true }), async (rig) => {
      const created = async (): Promise<string> => (await tmux.exec(['tmux', 'list-sessions', '-F', '#{session_created}:#{session_name}'])).out
      const pane = async (): Promise<string> => {
        for (let attempt = 0; attempt < 250 && (await panes()).length === 0; attempt += 1) await Bun.sleep(20)
        return created()
      }
      await rig.command('providerLogin', { provider: 'gemini' })
      const before = await pane()
      await Bun.sleep(1100)
      expect((await rig.command('providerLogin', { provider: 'gemini' })).ok).toBe(true)
      expect((await panes()).length).toBe(1)
      expect(await created()).not.toEqual(before)
      expect(results(rig)).toEqual([])
    })
  })

  test('hello declares login only for a provider that has a login block', async () => {
    await withAcp({}, { ...options(), extraProviders: [{ id: 'plain', label: 'Plain' }] }, (rig) => {
      const providers = rig.conn.of('hello')[0]?.providers
      expect(providers?.find((p) => p.id === 'gemini')?.capabilities.login).toBe(true)
      expect(providers?.find((p) => p.id === 'plain')?.capabilities.login).toBe(false)
      expect(providers?.find((p) => p.id === 'claude')?.capabilities.login).toBe(false)
    })
  })

  test('a good code ends in loginResult ok, the link was sent first and the pane is gone', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await begin(rig)
      expect(prompts(rig)[0]).toMatchObject({ provider: 'gemini' })
      expect(prompts(rig)[0]?.url).toStartWith('https://accounts.google.com/o/oauth2/v2/auth?client_id=fake')
      expect((await panes()).length).toBe(1)
      const sent = await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(sent.ok).toBe(true)
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: true })
      expect(await panes()).toEqual([])
    })
  })

  test('a program that prints success and exits at once still ends in loginResult ok and leaves no pane', async () => {
    await withAcp({}, options({ code: GOOD, exitAfterResult: true }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: true })
      expect(await panes()).toEqual([])
    })
  })

  test('a program that prints its failure and exits at once fails with that line and leaves no pane', async () => {
    await withAcp({}, options({ code: GOOD, exitAfterResult: true }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: WRONG })
      const result = await finished(rig)
      expect(result).toMatchObject({ ok: false, reason: 'Error: invalid authorization code' })
      expect(await panes()).toEqual([])
    })
  })

  test('a wrong code ends in loginResult failed with the failure line and never with the code', async () => {
    await withAcp({}, options({ code: GOOD, echoCodeInError: true }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: WRONG })
      const result = await finished(rig)
      expect(result).toMatchObject({ type: 'loginResult', provider: 'gemini', ok: false })
      expect(result?.reason).toContain('invalid authorization code')
      expect(result?.reason).not.toContain(WRONG)
      expect(await panes()).toEqual([])
    })
  })

  test('no link on the screen fails at the timeout with the last screen line and removes the pane', async () => {
    await withAcp({}, options({ noUrl: true }, { timeoutMs: 700 }), async (rig) => {
      expect((await rig.command('providerLogin', { provider: 'gemini' })).ok).toBe(true)
      const result = await finished(rig)
      expect(result).toMatchObject({ ok: false, reason: 'Starting the login helper...' })
      expect(prompts(rig)).toEqual([])
      expect(await panes()).toEqual([])
    })
  })

  test('a link longer than the protocol allows fails with a reason code and no sentence', async () => {
    const long = `printf 'https://accounts.google.com/'; head -c 5000 /dev/zero | tr '\\0' a; echo; sleep 5`
    await withAcp({}, options({}, { cmd: ['sh', '-c', long] }), async (rig) => {
      await rig.command('providerLogin', { provider: 'gemini' })
      expect(await finished(rig)).toEqual({ type: 'loginResult', provider: 'gemini', ok: false, code: 'link_too_long' })
      expect(prompts(rig)).toEqual([])
      expect(await panes()).toEqual([])
    })
  })

  test('a program that exits without a link fails at once with its last line', async () => {
    await withAcp({}, options({}, { cmd: ['sh', '-c', 'echo boom; sleep 0.4; exit 1'] }), async (rig) => {
      await rig.command('providerLogin', { provider: 'gemini' })
      expect(await finished(rig)).toMatchObject({ ok: false, reason: 'boom' })
      expect(await panes()).toEqual([])
    })
  })

  test('a screen that never asks for the code times out and the code is never typed', async () => {
    await withAcp({}, options({ hang: true }, { timeoutMs: 900 }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      const result = await finished(rig)
      expect(result).toMatchObject({ ok: false })
      expect(await panes()).toEqual([])
      expect(leaks(rig, GOOD)).toEqual([])
    })
  })

  test('a screen that answers nothing after the code times out and the code stays out of the reason', async () => {
    await withAcp({}, options({ silent: true }, { timeoutMs: 1200 }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: WRONG })
      const result = await finished(rig)
      expect(result).toMatchObject({ ok: false })
      expect(result?.reason ?? '').not.toContain(WRONG)
      expect(await panes()).toEqual([])
    })
  })

  test('the program dying after the code fails the login and removes the pane', async () => {
    await withAcp({}, options({ exitOnCode: true }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toMatchObject({ ok: false })
      expect(await panes()).toEqual([])
    })
  })

  test('after use the code is in no log, state file, hub message or reason', async () => {
    await withAcp({}, options({ code: GOOD, echoCodeInError: true }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: WRONG })
      await finished(rig)
      expect(leaks(rig, WRONG)).toEqual([])
    })
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      await finished(rig)
      expect(leaks(rig, GOOD)).toEqual([])
    })
  })

  test('a second login while one waits for the code starts no second pane and sends the same link again', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await begin(rig)
      expect((await rig.command('providerLogin', { provider: 'gemini' })).ok).toBe(true)
      await waitUntil(() => prompts(rig).length === 2)
      expect((await panes()).length).toBe(1)
      expect(prompts(rig)[1]).toEqual(prompts(rig)[0])
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      expect(await finished(rig)).toMatchObject({ ok: true })
    })
  })

  test('a login can start again after the previous one ended', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      await finished(rig)
      await rig.command('providerLogin', { provider: 'gemini' })
      await waitUntil(() => prompts(rig).length === 2)
      expect((await panes()).length).toBe(1)
    })
  })

  test('a provider without a login block, claude and an unknown id answer provider_unknown and open no pane', async () => {
    await withAcp({}, { ...options(), extraProviders: [{ id: 'plain', label: 'Plain' }] }, async (rig) => {
      for (const provider of ['plain', 'claude', 'ghost']) {
        const reply = await rig.command('providerLogin', { provider })
        expect(reply).toMatchObject({ ok: false, error: { code: 'provider_unknown' } })
      }
      expect(await panes()).toEqual([])
    })
  })

  test('a code with no login waiting is ignored and sends nothing', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      expect((await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })).ok).toBe(true)
      expect(await panes()).toEqual([])
      expect(results(rig)).toEqual([])
    })
  })

  test('a code that arrives before the link is ignored and is not typed into the pane', async () => {
    await withAcp({}, options({ code: GOOD, urlDelayMs: 400 }), async (rig) => {
      await rig.command('providerLogin', { provider: 'gemini' })
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      await waitUntil(() => prompts(rig).length === 1)
      const capture = () => tmux.exec(['tmux', 'capture-pane', '-p', '-J', '-t', `=${tmux.prefix}plogin-gemini:`])
      let screen = (await capture()).out
      for (let attempt = 0; attempt < 250 && !screen.includes('Enter the authorization code:'); attempt += 1) {
        await Bun.sleep(20)
        screen = (await capture()).out
      }
      expect(screen).toContain('Enter the authorization code:')
      expect(screen).not.toContain(GOOD)
      expect(results(rig)).toEqual([])
    })
  })

  test('stopping the agent removes a pending login pane', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await begin(rig)
      expect((await panes()).length).toBe(1)
      await rig.run.stop()
      expect(await panes()).toEqual([])
    })
  })

  test('a pane left by a crashed agent is removed when the next agent starts', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await tmux.exec(['tmux', 'new-session', '-d', '-s', `${tmux.prefix}plogin-gemini`, 'sleep 60'])
      expect((await panes()).length).toBe(1)
      await rig.restart()
      expect(await panes()).toEqual([])
    })
  })

  test('the pane runs on the private server with the configured environment and the claude login panes are left alone', async () => {
    await withAcp({}, options({ code: GOOD }), async (rig) => {
      await tmux.exec(['tmux', 'new-session', '-d', '-s', `${tmux.prefix}login-abcd1234`, 'sleep 60'])
      await begin(rig)
      const env = await tmux.exec(['tmux', 'show-environment', '-t', `=${tmux.prefix}plogin-gemini`, 'FAKE_LOGIN'])
      expect(env.out).toContain('GOOD-CODE')
      const claude = await tmux.exec(['tmux', 'has-session', '-t', `=${tmux.prefix}login-abcd1234`])
      expect(claude.code).toBe(0)
      await tmux.exec(['tmux', 'kill-session', '-t', `=${tmux.prefix}login-abcd1234`])
    })
  })
})

describe.skipIf(!tmuxAvailable)('provider login e-mail', () => {
  const run = async (script: object, over: Record<string, unknown>) => {
    const sent: AgentToHub[] = []
    const seen: unknown[][] = []
    const provider = providerConfigSchema.parse({ id: 'gemini', label: 'Gemini', cmd: ['x'], login: loginBlock(script, over) })
    const logins = new ProviderLogins({
      providers: [provider],
      exec,
      clock: realClock,
      prefix: tmux.prefix,
      home: tmux.dir,
      machine: 'm',
      pollMs: 25,
      send: (msg) => sent.push(msg) > 0,
      onError: () => undefined,
      loggedIn: (...args) => seen.push(args),
    })
    await logins.start('gemini')
    await waitUntil(() => sent.some((m) => m.type === 'loginPrompt'))
    logins.submitCode('gemini', GOOD)
    await waitUntil(() => sent.some((m) => m.type === 'loginResult'))
    await logins.stop()
    return { result: sent.find((m) => m.type === 'loginResult'), seen }
  }

  test('a successful login reports the e-mail from emailPattern', async () => {
    const { result, seen } = await run({ email: 'a@example.com' }, { emailPattern: 'Logged in as (\\S+?)\\.?\\s*$' })
    expect(result).toEqual({ type: 'loginResult', provider: 'gemini', ok: true, email: 'a@example.com' })
    expect(seen).toEqual([['gemini', 'default', 'a@example.com']])
  })

  test('without emailPattern the result has no e-mail and loggedIn still fires', async () => {
    const { result, seen } = await run({ email: 'a@example.com' }, {})
    expect(result).toEqual({ type: 'loginResult', provider: 'gemini', ok: true })
    expect(seen).toEqual([['gemini', 'default', undefined]])
  })
})

describe.skipIf(!tmuxAvailable)('provider login refreshes the account', () => {
  test('an e-mail from the login is saved and usage is probed again', async () => {
    let calls = 0
    const signedIn = readFileSync(join(import.meta.dir, 'fixtures', 'agy-usage.json'), 'utf8')
    const acpUsageExec = () => Promise.resolve(++calls === 1 ? { code: 1, out: 'Error: Please sign in to view account usage.' } : { code: 0, out: signedIn })
    const usage = { cmd: ['agy', 'usage', '--json'], format: 'antigravity' }
    const provider = { login: loginBlock({ email: 'a@example.com' }, { emailPattern: 'Logged in as (\\S+?)\\.?\\s*$' }), usage }
    await withAcp({}, { provider, rawConfig: true, config: { tmuxPrefix: tmux.prefix }, runtime: { exec, loginPollMs: 25, acpUsageExec } }, async (rig) => {
      await waitUntil(() => calls === 1)
      await begin(rig)
      await rig.command('providerLoginCode', { provider: 'gemini', code: GOOD })
      await finished(rig)
      await waitUntil(() => calls > 1)
      const saved = (JSON.parse(readFileSync(join(rig.run.home, 'agent.json'), 'utf8')) as { accounts: unknown }).accounts
      expect(saved).toContainEqual({ id: 'default', provider: 'gemini', email: 'a@example.com' })
      await waitUntil(() => rig.conn.of('accounts').at(-1)?.providerAccounts?.[0]?.email === 'a@example.com')
      expect(rig.conn.of('accounts').at(-1)?.providerAccounts).toEqual([
        { provider: 'gemini', id: 'default', isDefault: true, email: 'a@example.com', loggedIn: true },
      ])
    })
  })
})
