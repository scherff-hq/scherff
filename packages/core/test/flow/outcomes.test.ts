import { expect } from 'bun:test'
import type { ProviderInfo } from '@scherff/protocol'
import { until } from '../support/helpers'
import { SID_A } from '../support/sessions'
import { eachStore } from '../support/stores'
import { CLAUDE_PROVIDER } from '../support/ws'
import { flowRig, snap } from './support'
import type { FlowRig } from './support'

const GEMINI: ProviderInfo = {
  id: 'gemini',
  label: 'Gemini CLI',
  capabilities: {
    ...CLAUDE_PROVIDER.capabilities,
    accounts: false,
    usage: false,
    handoff: false,
    rollover: false,
    compact: false,
    terminal: false,
    subagents: false,
  },
}

async function started(env: Parameters<typeof flowRig>[0]): Promise<FlowRig> {
  const r = await flowRig(env)
  r.connect('mac', [snap('g1', { sessionId: SID_A, provider: 'gemini' })], { providers: [CLAUDE_PROVIDER, GEMINI] })
  await until(() => r.directory.get('g1@mac')?.conversationId !== undefined)
  return r
}

const notices = async (r: FlowRig) => (await r.blocks('g1@mac')).flat().filter((b) => b.type === 'notice')

eachStore('a provider that exits is reported with its exit code and the clipped last stderr line', async (env) => {
  const r = await started(env)
  await r.hook('mac', 'g1', 'SessionEnd', { reason: 'provider_exited', exit_code: 3, error: 'x'.repeat(400) })
  await r.flow.settled()
  const [first] = await notices(r)
  expect(first).toMatchObject({ code: 'provider_exited_detail', params: { provider: 'Gemini CLI', machine: 'MacBook', code: 3 } })
  const clipped = String(first?.type === 'notice' ? first.params?.error : '')
  expect(clipped.length).toBeGreaterThan(0)
  expect(clipped.length).toBeLessThan(400)
})

eachStore('a provider that exits without stderr is reported with the code only', async (env) => {
  const r = await started(env)
  await r.hook('mac', 'g1', 'SessionEnd', { reason: 'provider_exited', exit_code: 1 })
  await r.flow.settled()
  expect(await notices(r)).toEqual([{ type: 'notice', code: 'provider_exited', params: { provider: 'Gemini CLI', machine: 'MacBook', code: 1 } }])
})

eachStore('a failed restart resume closes with the resume_failed notice and a plain close says nothing', async (env) => {
  const r = await started(env)
  await r.hook('mac', 'g1', 'SessionEnd', { reason: 'closed' })
  await r.hook('mac', 'g1', 'SessionEnd', { reason: 'resume_failed', error: 'no such session' })
  await r.flow.settled()
  expect(await notices(r)).toEqual([{ type: 'notice', code: 'resume_failed', params: { provider: 'Gemini CLI', machine: 'MacBook' } }])
})

eachStore('a stop with a reason other than end_turn or cancelled is reported next to the done message', async (env) => {
  const r = await started(env)
  await r.hook('mac', 'g1', 'Stop', { stop_reason: 'end_turn' })
  await r.hook('mac', 'g1', 'Stop', { stop_reason: 'cancelled' })
  await r.flow.settled()
  expect(await notices(r)).toEqual([
    { type: 'notice', code: 'done' },
    { type: 'notice', code: 'done' },
  ])
  await r.hook('mac', 'g1', 'Stop', { stop_reason: 'max_tokens' })
  await r.flow.settled()
  expect((await notices(r)).slice(2)).toEqual([
    { type: 'notice', code: 'turn_stopped', params: { provider: 'Gemini CLI', reason: 'max_tokens' } },
    { type: 'notice', code: 'done' },
  ])
})
