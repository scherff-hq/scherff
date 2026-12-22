import { expect } from 'bun:test'
import { COMPUTER_USE_NOTICE_DELAY_MS } from '../../src/index'
import { manualClock } from '../input/support'
import { SID_A } from '../support/sessions'
import { eachStore } from '../support/stores'
import type { StoreEnv } from '../support/stores'
import { snap } from '../flow/support'
import { awaiting, interactRig, messagesWith, noticeCodes, settle, started } from './support'

const computerUseCase = async (env: StoreEnv, mode: 'desk' | 'away', skill: string) => {
  const clock = manualClock()
  const r = await interactRig(env, { clock })
  await r.start('mac', [awaiting('t1')])
  await r.store.settings.setMode(mode)
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_input: { skill } }, awaiting('t1'))
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
  clock.advance(COMPUTER_USE_NOTICE_DELAY_MS)
  await settle(r)
  const messages = await messagesWith(r, 't1@mac', 'notice')
  expect(messages.map((m) => [m.blocks, m.notify])).toEqual([[[{ type: 'notice', code: 'needs_terminal' }], mode === 'away']])
}

const computerUseSettled = async (env: StoreEnv, event: 'PostToolUse' | 'Stop' | 'StopFailure') => {
  const clock = manualClock()
  const r = await interactRig(env, { clock })
  await r.start('mac', [awaiting('t1')])
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_use_id: 'u1', tool_input: { skill: 'computer-use' } }, awaiting('t1'))
  await r.hook('mac', 't1', event, { tool_name: 'Skill', tool_use_id: 'u1' }, awaiting('t1'))
  clock.advance(COMPUTER_USE_NOTICE_DELAY_MS * 2)
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).not.toContain('needs_terminal')
}

eachStore('the computer-use notice is cancelled when the tool call finishes', (env) => computerUseSettled(env, 'PostToolUse'))

eachStore('another tool call finishing does not cancel the computer-use notice', async (env) => {
  const clock = manualClock()
  const r = await interactRig(env, { clock })
  await r.start('mac', [awaiting('t1')])
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_use_id: 'u1', tool_input: { skill: 'computer-use' } }, awaiting('t1'))
  await r.hook('mac', 't1', 'PostToolUse', { tool_name: 'Bash', tool_use_id: 'u2' }, awaiting('t1'))
  clock.advance(COMPUTER_USE_NOTICE_DELAY_MS)
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toContain('needs_terminal')
})

eachStore('the computer-use notice is skipped when the session ended before the timer fired', async (env) => {
  const clock = manualClock()
  const r = await interactRig(env, { clock })
  await r.start('mac', [awaiting('t1')])
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_input: { skill: 'computer-use' } }, awaiting('t1'))
  r.agents.mac?.send({ type: 'sessionEvent', event: { kind: 'bridge', session: snap('t1', { sessionId: SID_A, status: 'ended', connected: false }) } })
  await settle(r)
  clock.advance(COMPUTER_USE_NOTICE_DELAY_MS)
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).not.toContain('needs_terminal')
})

eachStore('the computer-use notice is cancelled when the turn stops', (env) => computerUseSettled(env, 'Stop'))

eachStore('the computer-use notice is cancelled when the turn fails', (env) => computerUseSettled(env, 'StopFailure'))

eachStore('the computer-use skill posts a silent notice in desk mode', (env) => computerUseCase(env, 'desk', 'computer-use'))

eachStore('the computer-use skill posts a loud notice in away mode, also with a plugin prefix', (env) =>
  computerUseCase(env, 'away', 'anthropic-skills:computer-use'),
)

eachStore('other skills post no notice', async (env) => {
  const r = await started(env, awaiting('t1'))
  await r.hook('mac', 't1', 'PreToolUse', { tool_name: 'Skill', tool_input: { skill: 'commit' } }, awaiting('t1'))
  await settle(r)
  expect(await noticeCodes(r, 't1@mac')).toEqual([])
})
