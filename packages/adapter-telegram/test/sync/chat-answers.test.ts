import { afterEach, expect, test } from 'bun:test'
import type { Message } from '@scherff/sdk'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs, mirrorRig, text, threaded } from '../support/mirror-rig'

afterEach(cleanMirrorRigs)

const chat = { kind: 'plugin', plugin: 'chat' } as const

test('a chat answer is sent once, with sound, when it is finished', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const answer = (body: string, notify: boolean): Message => text(10, c, body, { author: chat, notify })
  core.emit({ type: 'message.created', message: answer('Half', false) })
  core.emit({ type: 'message.updated', message: answer('Half an ans', false) })
  core.emit({ type: 'message.updated', message: answer('Whole answer', true) })
  await waitFor(() => bot.of('sendMessage').length === 1, 'sent')
  core.emit({ type: 'message.updated', message: answer('Whole answer, more', true) })
  await waitFor(() => bot.of('editMessageText').length === 1, 'edited')
  expect(bot.of('sendMessage').map((call) => [call.params.text, call.params.disable_notification])).toEqual([['Whole answer', false]])
})
