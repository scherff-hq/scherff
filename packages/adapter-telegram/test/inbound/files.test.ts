import { afterEach, expect, test } from 'bun:test'
import { t } from '@scherff/sdk'
import { waitFor } from '../support/fake-bot'
import { cleanMirrorRigs } from '../support/mirror-rig'
import { inboundRig, owner, sentText } from '../support/inbound-rig'
import type { InboundRig } from '../support/inbound-rig'

afterEach(cleanMirrorRigs)

const MB = 1024 * 1024

function upload(rig: InboundRig): Extract<(typeof rig.core.sent)[number], { type: 'uploadFile' }> {
  const intent = rig.core.sent.at(-1)
  if (intent?.type !== 'uploadFile') throw new Error('no upload')
  return intent
}

test('the largest photo size is downloaded and uploaded as an image with its caption', async () => {
  const rig = await inboundRig()
  rig.bot.file('docs/big', new Uint8Array([1, 2, 3]))
  rig.bot.file('docs/small', new Uint8Array([9]))
  const photo = [
    { file_id: 'small', file_unique_id: 'u1', file_size: 1 },
    { file_id: 'big', file_unique_id: 'u2', file_size: 300 },
  ]
  await rig.send(owner(rig.thread, { message_id: 41, photo, caption: 'look' }))
  const intent = upload(rig)
  expect(intent).toMatchObject({ conversationId: rig.conversation.id, image: true, caption: 'look', name: 'photo-u2.jpg' })
  expect([...intent.bytes]).toEqual([1, 2, 3])
  expect(await rig.core.ctx.refs.core('message', '41')).toBeDefined()
})

test('a photo over 20 MB is refused without a download', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { photo: [{ file_id: 'huge', file_unique_id: 'u', file_size: 21 * MB }] }))
  expect(rig.core.sent).toEqual([])
  expect(rig.bot.of('getFile')).toHaveLength(0)
  expect(sentText(rig)).toEqual([t('en', 'file_too_large', { max: 20 * MB })])
})

test('a size only getFile reveals is checked before the download', async () => {
  const rig = await inboundRig()
  rig.bot.script('getFile', { result: { file_id: 'x', file_unique_id: 'u', file_size: 25 * MB, file_path: 'docs/x' } })
  await rig.send(owner(rig.thread, { document: { file_id: 'x', file_unique_id: 'u', file_name: 'a.bin' } }))
  expect(rig.core.sent).toEqual([])
  expect(sentText(rig)).toEqual([t('en', 'file_too_large', { max: 20 * MB })])
})

test('a document keeps its name and uploads as a non-image', async () => {
  const rig = await inboundRig()
  rig.bot.file('docs/d1', new TextEncoder().encode('hello'))
  await rig.send(owner(rig.thread, { document: { file_id: 'd1', file_unique_id: 'ud', file_name: 'a.txt', file_size: 5 } }))
  expect(upload(rig)).toMatchObject({ name: 'a.txt', image: false })
  expect(upload(rig).caption).toBeUndefined()
})

test('a failed download tells the owner and sends nothing to core', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { document: { file_id: 'missing', file_unique_id: 'ud', file_name: 'a.txt', file_size: 5 } }))
  expect(rig.core.sent).toEqual([])
  expect(sentText(rig)).toEqual([t('en', 'file_failed')])
})

test('a core refusal of an upload is shown in the topic', async () => {
  const rig = await inboundRig()
  rig.bot.file('docs/d1', new Uint8Array([1]))
  rig.core.reply = () => ({ ok: false, code: 'session_ended' })
  await rig.send(owner(rig.thread, { document: { file_id: 'd1', file_unique_id: 'ud', file_name: 'a.txt', file_size: 1 } }))
  expect(sentText(rig)).toHaveLength(1)
})

test('files in the control topic or an unknown thread are ignored', async () => {
  const rig = await inboundRig(1, { kind: 'control' })
  rig.bot.file('docs/d1', new Uint8Array([1]))
  const document = { file_id: 'd1', file_unique_id: 'ud', file_name: 'a.txt', file_size: 1 }
  await rig.send(owner(rig.thread, { document }))
  await rig.send(owner(999, { document }))
  expect(rig.core.sent).toEqual([])
  expect(rig.bot.of('getFile')).toHaveLength(0)
})

const KINDS: { kind: string; payload: Record<string, unknown>; name: string; image: boolean }[] = [
  { kind: 'voice', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4 }, name: 'voice-uv.ogg', image: false },
  { kind: 'audio', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4, file_name: 'song.mp3' }, name: 'song.mp3', image: false },
  { kind: 'audio', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4 }, name: 'audio-uv.mp3', image: false },
  { kind: 'video', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4 }, name: 'video-uv.mp4', image: false },
  { kind: 'video_note', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4 }, name: 'video_note-uv.mp4', image: false },
  { kind: 'animation', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4 }, name: 'animation-uv.mp4', image: false },
  { kind: 'sticker', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4 }, name: 'sticker-uv.webp', image: false },
  { kind: 'sticker', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4, is_animated: true }, name: 'sticker-uv.tgs', image: false },
  { kind: 'sticker', payload: { file_id: 'v', file_unique_id: 'uv', file_size: 4, is_video: true }, name: 'sticker-uv.webm', image: false },
]

for (const entry of KINDS) {
  test(`${entry.kind} (${entry.name}) goes to the session as a file`, async () => {
    const rig = await inboundRig()
    rig.bot.file('docs/v', new Uint8Array([7, 7, 7, 7]))
    await rig.send(owner(rig.thread, { [entry.kind]: entry.payload, caption: 'cap' }))
    expect(upload(rig)).toMatchObject({ name: entry.name, image: entry.image, caption: 'cap' })
    expect(upload(rig).bytes).toHaveLength(4)
    expect(rig.bot.of('sendMessage')).toHaveLength(0)
  })
}

test('a media file over 20 MB is refused like a document', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { video: { file_id: 'v', file_unique_id: 'uv', file_size: 30 * MB } }))
  expect(rig.core.sent).toEqual([])
  expect(sentText(rig)).toEqual([t('en', 'file_too_large', { max: 20 * MB })])
})

function sentMessage(rig: InboundRig): string {
  const intent = rig.core.sent.at(-1)
  if (intent?.type !== 'userMessage') throw new Error('no message')
  return intent.text
}

test('a location goes as catalog text with a maps link', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { location: { latitude: 41.0082, longitude: 28.9784 } }))
  expect(sentMessage(rig)).toContain('📍 41.0082, 28.9784')
  expect(sentMessage(rig)).toContain('https://www.google.com/maps?q=41.0082,28.9784')
})

test('a venue goes as catalog text with title, address and link', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { venue: { location: { latitude: 1.5, longitude: 2.5 }, title: 'Cafe', address: 'Main St 1' } }))
  expect(sentMessage(rig)).toContain('Cafe')
  expect(sentMessage(rig)).toContain('Main St 1')
  expect(sentMessage(rig)).toContain('maps?q=1.5,2.5')
})

test('a contact goes as catalog text', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { contact: { phone_number: '+900', first_name: 'Ada', last_name: 'L' } }))
  expect(sentMessage(rig)).toContain('Ada L')
  expect(sentMessage(rig)).toContain('+900')
})

test('a poll or any update with nothing sendable is ignored without a reply', async () => {
  const rig = await inboundRig()
  await rig.send(owner(rig.thread, { poll: { id: 'p', question: 'q', options: [] } }))
  await rig.send(owner(rig.thread, { new_chat_title: 'x' }))
  expect(rig.core.sent).toEqual([])
  expect(rig.bot.of('sendMessage')).toHaveLength(0)
})

test('media in a topic core refuses replies with the refusal text', async () => {
  const rig = await inboundRig()
  rig.core.reply = () => ({ ok: false, code: 'session_ended' })
  await rig.send(owner(rig.thread, { location: { latitude: 1, longitude: 2 } }))
  await waitFor(() => rig.bot.of('sendMessage').length === 1, 'refusal shown')
})
