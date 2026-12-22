import { describe, expect } from 'bun:test'
import type { Account } from '@scherff/protocol'
import { ACCOUNTS } from '../control/support'
import { OK } from '../../src/index'
import { eachStore } from '../support/stores'
import { assistantLine, dirtyState, modelLine, SID, userLine, world } from './support'

const MODELS = [
  { id: 'big', label: 'Big' },
  { id: 'small', label: 'Small' },
]

const connection = (kind: string, models = MODELS, error?: string): Account => ({
  id: 'cafe0002',
  isDefault: false,
  label: 'Cloud',
  api: { kind, models, hub: true, ...(error === undefined ? {} : { error }) },
})

const target = (account: Account) => ({ srvAccounts: [...ACCOUNTS.slice(0, 1), account] })

const pick = { accountId: 'cafe0002' }

const untouched = ['mac:stop', 'mac:wip', 'srv:transfer', 'srv:resume']

const copy = (model: string) => [userLine('hello'), modelLine(model), modelLine('<synthetic>'), modelLine('side', { isSidechain: true })]

describe('handoff to a gemini or openai connection', () => {
  for (const mode of ['confirm', 'wip'] as const) {
    eachStore(`${mode} refuses a model the target does not offer before the source is stopped or pushed`, async (env) => {
      const w = await world(env, {
        ...target(connection('gemini')),
        copy: copy('claude-x'),
        ...(mode === 'wip' ? { state: dirtyState } : {}),
      })
      expect(await w.act(mode, pick)).toEqual(OK)
      expect(w.order.filter((step) => untouched.includes(step))).toEqual([])
      expect((await w.codes()).slice(-4)).toEqual(['handoff_failed', 'step_check', 'connection_model_required', 'handoff_untouched'])
    })
  }

  eachStore('an offline source is checked from its stored copy', async (env) => {
    const w = await world(env, { ...target(connection('openai')), copy: copy('claude-x') })
    await w.dropMac()
    await w.act('offline', pick)
    expect(w.order.filter((step) => step.startsWith('srv:'))).toEqual([])
    expect((await w.codes()).slice(-2)).toEqual(['connection_model_required', 'handoff_untouched'])
  })

  eachStore('the error of an unread model list is the reason', async (env) => {
    const w = await world(env, { ...target(connection('gemini', [], 'connection_unreachable')), copy: copy('big') })
    await w.act('confirm', pick)
    expect(w.order.filter((step) => untouched.includes(step))).toEqual([])
    expect((await w.codes()).slice(-2)).toEqual(['connection_unreachable', 'handoff_untouched'])
  })

  for (const [name, account, last] of [
    ['an offered model', connection('gemini'), 'big'],
    ['the only model', connection('openai', MODELS.slice(1)), 'claude-x'],
    ['an anthropic connection', connection('anthropic'), 'claude-x'],
  ] as const) {
    eachStore(`goes through with ${name}`, async (env) => {
      const w = await world(env, { ...target(account), copy: copy(last) })
      await w.act('confirm', pick)
      expect(w.order).toContain('srv:resume')
      expect(w.kinds('resume')[0]).toMatchObject({ sessionId: SID, accountId: 'cafe0002' })
    })
  }

  eachStore('the default account of the target is not checked', async (env) => {
    const w = await world(env, { copy: [userLine('hello'), assistantLine('done')] })
    await w.act('confirm')
    expect(w.order).toContain('srv:resume')
    expect(w.kinds('resume')[0]).not.toHaveProperty('accountId')
  })
})
