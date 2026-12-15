import { afterEach, expect, test } from 'bun:test'
import { ulid } from '@scherff/sdk/testing'
import type { Block } from '@scherff/sdk'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs, mirrorRig, reply, threaded } from '../support/mirror-rig'

afterEach(cleanMirrorRigs)

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const TEXT = new TextEncoder().encode('plain text')

function file(n: number, name: string, extra: { caption?: string; size?: number } = {}): Block {
  return { type: 'file', fileId: ulid(n), name, size: extra.size ?? 5, mime: 'application/octet-stream', ...extra }
}

test('an image goes as a photo with its caption and other files as documents', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.files.set(ulid(50), { name: 'shot.png', mime: 'image/png', bytes: PNG })
  core.files.set(ulid(51), { name: 'notes.txt', mime: 'text/plain', bytes: TEXT })
  core.emit({ type: 'message.created', message: reply(10, c, [file(50, 'shot.png', { caption: 'a <b> shot' }), file(51, 'notes.txt')]) })
  await waitFor(() => bot.of('sendPhoto').length === 1 && bot.of('sendDocument').length === 1, 'both files')
  expect(bot.of('sendPhoto')[0]?.params).toMatchObject({ message_thread_id: '601', caption: 'a &lt;b&gt; shot' })
  expect(bot.of('sendPhoto')[0]?.files[0]?.name).toBe('shot.png')
  expect(bot.of('sendDocument')[0]?.files[0]?.name).toBe('notes.txt')
  expect(bot.of('sendMessage')).toHaveLength(0)
  await waitFor(() => core.rigged.store.get('cursor') === 1, 'handled')
  expect(await core.ctx.refs.external('message', ulid(10))).toBe('f1001,f1002')
})

test('a photo the Bot API rejects with 400 is sent again as a document', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.files.set(ulid(50), { name: 'shot.png', mime: 'image/png', bytes: PNG })
  bot.script('sendPhoto', { status: 400, description: 'Bad Request: PHOTO_INVALID_DIMENSIONS' })
  core.emit({ type: 'message.created', message: reply(10, c, [file(50, 'shot.png')]) })
  await waitFor(() => bot.of('sendDocument').length === 1, 'document fallback')
  expect(bot.of('sendPhoto')).toHaveLength(1)
})

test('an image over 10 MB goes as a document', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const big = new Uint8Array(10 * 1024 * 1024 + 1)
  big.set(PNG)
  core.files.set(ulid(50), { name: 'big.png', mime: 'image/png', bytes: big })
  core.emit({ type: 'message.created', message: reply(10, c, [file(50, 'big.png')]) })
  await waitFor(() => bot.of('sendDocument').length === 1, 'document')
  expect(bot.of('sendPhoto')).toHaveLength(0)
})

test('a caption of 1024 angle brackets is clipped after escaping to at most 1024 characters', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.files.set(ulid(51), { name: 'notes.txt', mime: 'text/plain', bytes: TEXT })
  core.emit({ type: 'message.created', message: reply(10, c, [file(51, 'notes.txt', { caption: '<'.repeat(1024) })]) })
  await waitFor(() => bot.of('sendDocument').length === 1, 'sent')
  const caption = String(bot.of('sendDocument')[0]?.params.caption)
  expect(caption.length).toBeLessThanOrEqual(1024)
  expect(caption.endsWith('…')).toBe(true)
  expect(caption).not.toMatch(/&(?!lt;)/)
  expect(caption.replace(/…$/, '').replace(/&lt;/g, '')).toBe('')
})

test('a file the core no longer has is logged and the rest of the message still goes out', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  core.emit({
    type: 'message.created',
    message: reply(10, c, [{ type: 'markdown', text: 'see file' }, file(60, 'gone.txt')]),
  })
  await waitFor(() => bot.of('sendMessage').length === 1, 'text sent')
  await waitFor(() => core.rigged.logged.some((entry) => entry.level === 'warn'), 'warned')
  expect(bot.of('sendDocument')).toHaveLength(0)
})

test('a short tool output goes inline and a long one as a Tool-output.txt document with the summary caption', async () => {
  const { core, bot } = await mirrorRig()
  const c = await threaded(core, 1)
  const status = (state: 'done' | 'error') => ({
    type: 'status' as const,
    calls: [{ id: 't1', tool: 'Bash', summary: '$ seq 5000', state }],
  })
  core.emit({ type: 'message.created', message: reply(9, c, [status('done')]) })
  await waitFor(() => bot.of('sendMessage').length === 1, 'status card')
  core.emit({ type: 'message.created', message: reply(10, c, [{ type: 'code', text: 'a<b' }]) })
  await waitFor(() => bot.of('sendMessage').length === 2, 'inline')
  expect(bot.of('sendMessage')[1]?.params.text).toBe('<pre>a&lt;b</pre>')
  const long = Array.from({ length: 5000 }, (_, i) => `l${String(i)}`).join('\n')
  core.emit({ type: 'message.created', message: reply(11, c, [{ type: 'code', text: long }]) })
  await waitFor(() => bot.of('sendDocument').length === 1, 'document')
  const call = bot.of('sendDocument')[0]
  expect(call?.files[0]?.name).toBe('Bash-output.txt')
  expect(new TextDecoder().decode(call?.files[0]?.bytes)).toBe(long)
  expect(call?.params.caption).toBe('$ seq 5000 · 5000 lines')
  expect(bot.of('sendMessage')).toHaveLength(2)
  core.emit({ type: 'message.updated', message: reply(9, c, [status('error')]) })
  core.emit({ type: 'message.created', message: reply(12, c, [{ type: 'code', text: 'bad' }]) })
  await waitFor(() => bot.of('sendMessage').some((m) => m.params.text === '❌ <pre>bad</pre>'), 'error prefix')
})
