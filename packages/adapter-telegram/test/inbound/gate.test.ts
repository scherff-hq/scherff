import { afterEach, expect, test } from 'bun:test'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs } from '../support/mirror-rig'
import { inboundRig, owner, tap } from '../support/inbound-rig'

afterEach(cleanMirrorRigs)

test('a message from another user or another chat never reaches core', async () => {
  const rig = await inboundRig()
  const { core, thread, bot } = rig
  await rig.send({ message: { message_id: 1, from: { id: 99 }, chat: { id: -100 }, message_thread_id: thread, text: 'hi' } })
  await rig.send({ message: { message_id: 2, from: { id: 1 }, chat: { id: -200 }, message_thread_id: thread, text: 'hi' } })
  await rig.send({ edited_message: { message_id: 3, from: { id: 99 }, chat: { id: -100 }, message_thread_id: thread, text: 'hi' } })
  expect(core.sent).toEqual([])
  expect(bot.of('sendMessage')).toHaveLength(0)
})

test('a tap from another user or another chat is answered so the spinner stops, and ignored', async () => {
  const rig = await inboundRig()
  const { core, bot } = rig
  await rig.send(tap('m:away', {}, 99))
  await rig.send(tap('m:away', {}, 1, -200))
  expect(core.sent).toEqual([])
  expect(bot.of('answerCallbackQuery')).toHaveLength(2)
  expect(bot.of('answerCallbackQuery').every((call) => call.params.text === undefined)).toBe(true)
})

test('the owner text in the right chat is the only one that passes', async () => {
  const rig = await inboundRig()
  const { core, thread } = rig
  await rig.send(owner(thread, { text: 'hello' }))
  await waitFor(() => core.sent.length === 1, 'sent')
  expect(core.sent).toHaveLength(1)
})
