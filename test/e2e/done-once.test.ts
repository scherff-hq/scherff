import { expect, setDefaultTimeout } from 'bun:test'
import { waitFor } from '../../packages/adapter-telegram/test/support/fake-bot'
import { chunkUpdate } from '../../packages/agent/test/support/acp'
import { until } from '../../packages/core/test/support/helpers'
import { eachStore } from '../../packages/core/test/support/stores'
import { ownerText, startFromWizard, withGemini } from './acp-support'

setDefaultTimeout(30_000)

eachStore('every finished turn leaves exactly one done notice in the conversation', async (env) => {
  const turn = { before: [chunkUpdate('reply')], result: { stopReason: 'end_turn' } }
  const script = { methods: { 'session/prompt': [turn, turn] } }
  await withGemini(env, script, {}, async (gem) => {
    const thread = await startFromWizard(gem, 'probe')
    const conversation = await gem.conversationOf('fake-session-1')
    ownerText(gem.bot, thread, 'go')
    const doneCount = async (): Promise<number> =>
      (await gem.messagesOf(conversation.id)).filter((m) => m.blocks.some((b) => b.type === 'notice' && b.code === 'done')).length
    await until(async () => (await doneCount()) >= 1)
    await waitFor(() => gem.fake.requests('session/prompt').length === 1, 'the prompt', 4000)
    ownerText(gem.bot, thread, 'again')
    await until(async () => (await doneCount()) >= 2)
    await waitFor(() => gem.fake.requests('session/prompt').length === 2, 'the second prompt', 4000)
    expect(await doneCount()).toBe(2)
  })
})
