import { describe, expect } from 'bun:test'
import type { CommandHandlers } from '@scherff/protocol'
import type { Action } from '@scherff/sdk'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { ACCOUNTS, controlRig, live } from './support'
import type { ControlRig } from './support'

const T1 = 'cafe0001'

const switchTo = (r: ControlRig): Action => ({ type: 'session.switchAccount', conversationId: r.conversation('t1@mac'), accountId: 'cafe0002' })

const ending = (r: ControlRig): CommandHandlers => ({
  stop: () => {
    r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: live('t1', { sessionId: T1, connected: false, status: 'ended' }) } })
    return undefined
  },
})

const names = (r: ControlRig): string[] =>
  r
    .commands('mac')
    .map((c) => c.name)
    .filter((n) => ['isHosted', 'stop', 'resume'].includes(n))

const noticeCodes = async (r: ControlRig) => (await r.all('t1@mac')).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'notice' ? [b.code] : []))

describe('switching to a gemini or openai connection', () => {
  const MODELS = [
    { id: 'big', label: 'Big' },
    { id: 'small', label: 'Small' },
  ]
  const connection = (kind: string, models = MODELS, error?: string) => ({
    id: 'cafe0002',
    isDefault: false,
    label: 'Cloud',
    api: { kind, models, hub: true as const, ...(error === undefined ? {} : { error }) },
  })
  const answered = (model: string) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', model, content: [] } })

  async function rig(env: StoreEnv, account: ReturnType<typeof connection>, last: string, status: 'idle' | 'busy' = 'idle') {
    const r = await controlRig(env)
    await r.up('mac', {
      accounts: [...ACCOUNTS, account],
      sessions: [live('t1', { sessionId: T1, account: 'default', status })],
      handlers: ending(r),
    })
    r.transcripts.store.append('mac', T1, 0, [answered(last), answered('<synthetic>')])
    return r
  }

  for (const status of ['idle', 'busy'] as const) {
    eachStore(`a model the connection does not offer is refused and the ${status} session stays as it is`, async (env) => {
      const r = await rig(env, connection('gemini'), 'claude-x', status)
      expect(await r.act(switchTo(r))).toEqual({ ok: false, code: 'connection_model_required' })
      await r.control.settled()
      expect(names(r)).toEqual([])
      expect(await noticeCodes(r)).not.toContain('switch_busy')
      expect(r.directory.accountOf(T1)).toBe('default')
    })
  }

  eachStore('the error of an unread model list is the reason', async (env) => {
    const r = await rig(env, connection('openai', [], 'connection_key_rejected'), 'big')
    expect(await r.act(switchTo(r))).toEqual({ ok: false, code: 'connection_key_rejected' })
    expect(names(r)).toEqual([])
  })

  for (const [name, account, last] of [
    ['an offered model', connection('gemini'), 'big'],
    ['the only model', connection('openai', MODELS.slice(1)), 'claude-x'],
    ['an anthropic connection', connection('anthropic'), 'claude-x'],
  ] as const) {
    eachStore(`switches with ${name}`, async (env) => {
      const r = await rig(env, account, last)
      expect(await r.act(switchTo(r))).toEqual({ ok: true })
      await r.control.settled()
      expect(names(r)).toEqual(['isHosted', 'stop', 'resume'])
    })
  }
})
