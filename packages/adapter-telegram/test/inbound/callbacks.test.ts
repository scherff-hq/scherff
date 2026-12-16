import { afterEach, expect, test } from 'bun:test'
import { t } from '@scherff/sdk'
import { ulid } from '@scherff/sdk/testing'
import { cleanMirrorRigs } from '../support/mirror-rig'
import { inboundRig, tap } from '../support/inbound-rig'

afterEach(cleanMirrorRigs)

test('a core button runs invokeAction and the tap is answered', async () => {
  const rig = await inboundRig()
  await rig.send(tap(`b:${ulid(20)}`))
  expect(rig.core.sent).toEqual([{ type: 'invokeAction', actionId: ulid(20) }])
  expect(rig.bot.of('answerCallbackQuery')).toHaveLength(1)
  expect(rig.bot.of('answerCallbackQuery')[0]?.params.text).toBeUndefined()
})

test('a stale button answers with the toast text and posts no chat message', async () => {
  const rig = await inboundRig()
  rig.core.reply = () => ({ ok: false, code: 'action_stale' })
  await rig.send(tap(`b:${ulid(20)}`))
  expect(rig.bot.of('answerCallbackQuery')[0]?.params.text).toBe(t('en', 'action_stale'))
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
})

test('an unknown prefix or a malformed id is answered and ignored', async () => {
  const rig = await inboundRig()
  await rig.send(tap('zz:1'))
  await rig.send(tap('b:not-an-id'))
  await rig.send(tap('d:3'))
  expect(rig.core.sent).toEqual([])
  expect(rig.bot.of('answerCallbackQuery')).toHaveLength(3)
})

const doneMarkup = {
  reply_markup: {
    inline_keyboard: [[{ text: 'Other', callback_data: `b:${ulid(21)}` }], [{ text: '📱 Switch to away mode', callback_data: 'm:away' }]],
  },
}

test('the mode button performs the mode change and flips the tapped button', async () => {
  const rig = await inboundRig()
  await rig.send(tap('m:away', { message_id: 1234, ...doneMarkup }))
  expect(rig.core.sent).toEqual([{ type: 'perform', action: { type: 'settings.mode', mode: 'away' } }])
  const edit = rig.bot.of('editMessageReplyMarkup')[0]
  expect(edit?.params.message_id).toBe(1234)
  expect(edit?.params.reply_markup).toEqual({
    inline_keyboard: [[{ text: 'Other', callback_data: `b:${ulid(21)}` }], [{ text: '🏠 Switch to desk mode', callback_data: 'm:desk' }]],
  })
  expect(rig.bot.of('answerCallbackQuery')).toHaveLength(1)
})

test('a refused mode change is a toast and the button stays', async () => {
  const rig = await inboundRig()
  rig.core.reply = () => ({ ok: false, code: 'not_supported' })
  await rig.send(tap('m:away', { message_id: 1234, ...doneMarkup }))
  expect(rig.bot.of('editMessageReplyMarkup')).toHaveLength(0)
  expect(rig.bot.of('answerCallbackQuery')[0]?.params.text).toBe(t('en', 'not_supported'))
})

test('an unknown mode value is ignored', async () => {
  const rig = await inboundRig()
  await rig.send(tap('m:sideways', { message_id: 1234, ...doneMarkup }))
  expect(rig.core.sent).toEqual([])
})
