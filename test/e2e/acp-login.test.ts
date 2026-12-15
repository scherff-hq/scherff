import { afterAll, beforeAll, expect, setDefaultTimeout } from 'bun:test'
import { join } from 'node:path'
import type { Exec } from '@scherff/agent'
import { waitFor } from '../../packages/adapter-telegram/test/support/fake-bot'
import { authRequired } from '../../packages/agent/test/support/acp'
import { privateTmux, tmuxAvailable, tmuxRequired } from '../../packages/agent/test/support/tmux'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { CONTROL_THREAD, everyText, filesHolding, ownerText, press, sentWith, textOf, withGemini } from './acp-support'

setDefaultTimeout(30_000)

const tmux = privateTmux()
const FAKE = join(import.meta.dir, '../../packages/agent/test/support/fake-login.ts')
const CODE = 'GOOD-CODE-4711'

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

const login = {
  cmd: [process.execPath, FAKE],
  env: { FAKE_LOGIN: JSON.stringify({ code: CODE }) },
  urlPattern: 'https://accounts\\.google\\.com/\\S+',
  codePrompt: 'Enter the authorization code:',
  successPattern: 'Authentication successful',
  failPattern: 'Error: .*',
  timeoutMs: 20_000,
}

const panes = async (): Promise<string[]> => {
  const listed = await tmux.exec(['tmux', 'list-sessions', '-F', '#{session_name}'])
  return listed.out.split('\n').filter((name) => name.includes('plogin-'))
}

if (tmuxAvailable || tmuxRequired) {
  eachStore(
    'a Gemini that is not logged in offers the Control login, the link arrives, the code is accepted and removed, and the result is a check mark',
    async (env) => {
      const script = { methods: { 'session/new': authRequired } }
      await withGemini(env, script, { provider: { login }, exec: routed, runtime: { loginPollMs: 25 } }, async (gem) => {
        const { bot, w } = gem
        await until(
          async () => (await w.adapter.ctx?.dashboard())?.machines.some((m) => m.providers.some((p) => p.id === 'gemini' && p.capabilities.login)) === true,
        )
        await press(bot, CONTROL_THREAD, '➕ New session')
        await press(bot, CONTROL_THREAD, '📁 demo')
        await press(bot, CONTROL_THREAD, 'Gemini')
        ownerText(bot, CONTROL_THREAD, '-')
        await waitFor(() => sentWith(bot, 'is not logged in on MacBook') !== undefined, 'the provider_auth line', 8000)
        expect(textOf(sentWith(bot, 'is not logged in on MacBook') ?? bot.calls[0] ?? thrown())).toContain('Gemini is not logged in on MacBook')
        await press(bot, CONTROL_THREAD, '🔑 Log in')
        await waitFor(() => sentWith(bot, 'Login link') !== undefined, 'the login link card', 8000)
        const card = sentWith(bot, 'Login link') ?? thrown()
        expect(textOf(card)).toContain('https://accounts.google.com/o/oauth2/v2/auth')
        expect((await panes()).length).toBe(1)
        const codeMessage = ownerText(bot, CONTROL_THREAD, CODE)
        await waitFor(() => everyText(bot).some((text) => text.includes('✅ Gemini is logged in on MacBook')), 'the check mark', 10_000)
        await waitFor(() => bot.of('deleteMessage').some((c) => Number(c.params.message_id) === codeMessage), 'the code message deleted', 4000)
        await until(async () => (await panes()).length === 0)
        expect(sentWith(bot, 'is not logged in on MacBook')).toBeDefined()
        const sent = JSON.stringify(bot.calls.filter((c) => c.method !== 'getUpdates'))
        expect(sent).not.toContain(CODE)
        expect(JSON.stringify(await (await fetch(`${gem.base}/api/boot`, { headers: { cookie: gem.cookie } })).json())).not.toContain(CODE)
        expect(filesHolding([gem.rig.home, env.home], CODE)).toEqual([])
        const control = (await gem.boot()).conversations.find((c) => c.kind === 'control')
        expect(JSON.stringify(await gem.messagesOf(control?.id ?? thrown()))).not.toContain(CODE)
        expect(gem.fake.requests('session/new').length).toBe(1)
      })
    },
  )
}

function thrown(): never {
  throw new Error('missing')
}
