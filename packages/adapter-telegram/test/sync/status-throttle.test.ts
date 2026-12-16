import { afterEach, expect, test } from 'bun:test'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs, mirrorRig, reply, threaded } from '../support/mirror-rig'

afterEach(cleanMirrorRigs)

const status = (n: number) => ({
  type: 'status' as const,
  calls: Array.from({ length: n }, (_, i) => ({ id: `c${String(i)}`, tool: 'Read', summary: `/f${String(i)}`, state: 'done' as const })),
})

test('five status updates in one second become one edit with the last state', async () => {
  const { core, bot, sleeper } = await mirrorRig()
  const c = await threaded(core, 1)
  const card = reply(10, c, [status(1)])
  core.emit({ type: 'message.created', message: card })
  await waitFor(() => bot.of('sendMessage').length === 1, 'card sent')
  for (let n = 2; n <= 6; n += 1) core.emit({ type: 'message.updated', message: { ...card, blocks: [status(n)] } })
  await waitFor(() => core.rigged.store.get('cursor') === 6, 'updates handled')
  expect(bot.of('editMessageText')).toHaveLength(0)
  expect(sleeper.asked).toContain(1500)
  sleeper.release()
  await waitFor(() => bot.of('editMessageText').length === 1, 'one edit')
  expect(String(bot.of('editMessageText')[0]?.params.text)).toContain('Read /f5')
  await Bun.sleep(30)
  expect(bot.of('editMessageText')).toHaveLength(1)
})

test('a status update after the window goes out at once', async () => {
  const { core, bot, clock } = await mirrorRig()
  const c = await threaded(core, 1)
  const card = reply(10, c, [status(1)])
  core.emit({ type: 'message.created', message: card })
  await waitFor(() => bot.of('sendMessage').length === 1, 'card sent')
  clock.now += 2000
  core.emit({ type: 'message.updated', message: { ...card, blocks: [status(2)] } })
  await waitFor(() => bot.of('editMessageText').length === 1, 'immediate edit')
})

test('a status card deleted while an edit waits is not edited afterwards', async () => {
  const { core, bot, sleeper } = await mirrorRig()
  const c = await threaded(core, 1)
  const card = reply(10, c, [status(1)])
  core.emit({ type: 'message.created', message: card })
  await waitFor(() => bot.of('sendMessage').length === 1, 'card sent')
  core.emit({ type: 'message.updated', message: { ...card, blocks: [status(2)] } })
  core.emit({ type: 'message.deleted', id: card.id, conversationId: c.id })
  await waitFor(() => bot.of('deleteMessage').length === 1, 'deleted')
  sleeper.release()
  await Bun.sleep(30)
  expect(bot.of('editMessageText')).toHaveLength(0)
})
