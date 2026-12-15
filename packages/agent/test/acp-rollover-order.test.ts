import { describe, expect, test } from 'bun:test'
import { waitUntil } from './support/acp'
import { withAcp } from './support/acp-agent'

const prompts = [{ delayMs: 150, result: { stopReason: 'end_turn' } }, { result: { stopReason: 'end_turn' } }]

describe('the rollover instruction of a provider session', () => {
  test('reaches the hub after the Stop of the turn that triggered it', async () => {
    const script = { methods: { 'session/prompt': prompts } }
    const config = { rollover: { thresholdTokens: 1_000_000, helloTimeoutMs: 1000 } }
    await withAcp(script, { config }, async (rig) => {
      const tag = await rig.launch()
      await rig.command('inbound', { tag, text: 'go' })
      await waitUntil(() => rig.hooks('UserPromptSubmit').length === 1)
      expect((await rig.command('rolloverStart', { tag, provider: 'gemini', keep: true })).ok).toBe(true)
      await waitUntil(() => rig.hooks('Stop').length === 2)
      const order = rig
        .hooks()
        .flatMap((h) => (h.hook.hook_event_name === 'Stop' || h.hook.hook_event_name === 'UserPromptSubmit' ? [h.hook.hook_event_name] : []))
      expect(order).toEqual(['UserPromptSubmit', 'Stop', 'UserPromptSubmit', 'Stop'])
      expect(rig.hooks('UserPromptSubmit')[1]?.hook.prompt).toContain('handoff')
    })
  })
})
