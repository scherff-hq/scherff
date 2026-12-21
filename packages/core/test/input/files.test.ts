import { expect } from 'bun:test'
import { FILE_CHUNK_BYTES, FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import type { CommandHandlers } from '@scherff/protocol'
import { until } from '../support/helpers'
import { SID_A } from '../support/sessions'
import { eachStore } from '../support/stores'
import { snap } from '../flow/support'
import { inputRig } from './support'
import type { InputRig } from './support'

const upload = (r: InputRig, bytes: Uint8Array<ArrayBuffer>, over: { caption?: string; image?: boolean; name?: string; origin?: string } = {}) =>
  r.input.intents.uploadFile(
    {
      type: 'uploadFile',
      conversationId: r.conversation('t1@mac'),
      name: over.name ?? 'photo.jpg',
      bytes,
      image: over.image ?? true,
      ...(over.caption === undefined ? {} : { caption: over.caption }),
    },
    over.origin ?? 'web',
  )

const filePuts = (r: InputRig) => r.commands('mac', 'filePut')

eachStore('an upload is saved on the session machine in chunks and its path reaches Claude as the English inbound line', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const big = new Uint8Array(FILE_CHUNK_BYTES + 10).map((_, i) => i % 251)
  expect(await upload(r, big, { caption: 'what is this?' })).toMatchObject({ ok: true })
  const puts = filePuts(r)
  expect(puts.map((c) => [c.args.offset, c.args.done ?? false])).toEqual([
    [0, false],
    [FILE_CHUNK_BYTES, true],
  ])
  expect(new Set(puts.map((c) => c.args.transferId)).size).toBe(1)
  const joined = Buffer.concat(puts.map((c) => Buffer.from(String(c.args.data), 'base64')))
  expect(new Uint8Array(joined)).toEqual(big)
  expect(r.commands('mac', 'inbound')).toEqual([{ name: 'inbound', args: { tag: 't1', text: 'Sent an image: /inbox/saved-file.png\nCaption: what is this?' } }])
  expect(r.session('t1@mac').status).toBe('busy')
  const messages = await r.all('t1@mac')
  expect(messages.map((m) => m.blocks[0]?.type)).toEqual(['file', 'notice'])
  expect(messages[1]?.blocks).toEqual([{ type: 'notice', code: 'file_saved', params: { path: '/inbox/saved-file.png' } }])
  const file = messages[0]?.blocks[0]
  if (file?.type !== 'file') throw new Error('no file block')
  expect(file).toMatchObject({ name: 'photo.jpg', size: big.length, mime: 'image/jpeg', caption: 'what is this?' })
  expect((await r.store.files.read(file.fileId))?.bytes).toEqual(big)
})

eachStore('a plain file without caption is announced as a file', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  await upload(r, new Uint8Array([1, 2, 3]), { name: 'notes.txt', image: false })
  expect(r.commands('mac', 'inbound')[0]?.args.text).toBe('Sent a file: /inbox/saved-file.png')
})

eachStore('an upload over FILE_PUT_MAX_BYTES answers file_too_large and sends nothing', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  expect(await upload(r, new Uint8Array(FILE_PUT_MAX_BYTES + 1))).toEqual({ ok: false, code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } })
  expect(filePuts(r)).toEqual([])
  expect(r.commands('mac', 'inbound')).toEqual([])
  expect(await r.all('t1@mac')).toEqual([])
})

eachStore('an upload to a busy session is queued, to a session awaiting an answer refused, to a closed one offers resume', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A, status: 'busy' })])
  expect(await upload(r, new Uint8Array([1]))).toMatchObject({ ok: true })
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'queued', params: { provider: 'Claude' } }])
  r.session('t1@mac').status = 'awaiting_permission'
  expect(await upload(r, new Uint8Array([1]))).toEqual({ ok: false, code: 'awaiting_answer' })
  r.session('t1@mac').connected = false
  r.session('t1@mac').status = 'ended'
  const before = filePuts(r).length
  expect(await upload(r, new Uint8Array([1]))).toMatchObject({ ok: true })
  expect(filePuts(r)).toHaveLength(before)
  expect((await r.all('t1@mac')).at(-1)?.blocks).toEqual([{ type: 'notice', code: 'session_ended' }])
})

eachStore('a machine that does not return a path, or errors, answers file_failed or passes the agent error code', async (env) => {
  const r = await inputRig(env)
  const handlers: CommandHandlers = { filePut: () => ({}) }
  await r.start('mac', [snap('t1', { sessionId: SID_A })], handlers)
  expect(await upload(r, new Uint8Array([1]))).toEqual({ ok: false, code: 'file_failed' })
  expect(r.commands('mac', 'inbound')).toEqual([])
  const again = await inputRig(env)
  await again.start('mac', [snap('t1', { sessionId: SID_A })], {
    filePut: () => {
      throw new Error('disk full')
    },
  })
  expect(await upload(again, new Uint8Array([1]))).toEqual({ ok: false, code: 'internal' })
})

const offer = (size: number, over: Record<string, unknown> = {}) => ({ type: 'fileOffer' as const, fileId: 'f1', tag: 't1', name: 'chart.png', size, ...over })

eachStore('a file offered by a session is pulled in chunks, stored, posted in its conversation and acknowledged', async (env) => {
  const r = await inputRig(env)
  const bytes = new Uint8Array(FILE_CHUNK_BYTES + 3).fill(7)
  const agent = await r.start('mac', [snap('t1', { sessionId: SID_A })], {
    fileGet: (a) => ({ data: Buffer.from(bytes.subarray(a.offset, a.offset + a.length)).toString('base64') }),
  })
  await r.store.settings.setMode('away')
  agent.send(offer(bytes.length, { caption: 'a chart' }))
  await until(() => r.commands('mac', 'fileDone').length === 1)
  expect(r.commands('mac', 'fileGet').map((c) => c.args.offset)).toEqual([0, FILE_CHUNK_BYTES])
  expect(r.commands('mac', 'fileDone')[0]?.args).toEqual({ fileId: 'f1', ok: true })
  const [message] = await r.all('t1@mac')
  expect(message?.author).toEqual({ kind: 'session' })
  expect(message?.notify).toBe(true)
  const block = message?.blocks[0]
  if (block?.type !== 'file') throw new Error('no file block')
  expect(block).toMatchObject({ name: 'chart.png', size: bytes.length, mime: 'image/png', caption: 'a chart' })
  expect((await r.store.files.read(block.fileId))?.bytes).toEqual(bytes)
})

eachStore('an offer for an unknown or closed session is refused with an error and stores nothing', async (env) => {
  const r = await inputRig(env)
  const agent = await r.start('mac', [snap('t1', { sessionId: SID_A })])
  agent.send(offer(3, { fileId: 'f2', tag: 'ghost' }))
  await until(() => r.commands('mac', 'fileDone').length === 1)
  expect(r.commands('mac', 'fileDone')[0]?.args).toEqual({ fileId: 'f2', ok: false, error: 'session is not connected' })
  r.session('t1@mac').connected = false
  agent.send(offer(3, { fileId: 'f3' }))
  await until(() => r.commands('mac', 'fileDone').length === 2)
  expect(r.commands('mac', 'fileDone')[1]?.args).toEqual({ fileId: 'f3', ok: false, error: 'session is not connected' })
  expect(r.commands('mac', 'fileGet')).toEqual([])
})

eachStore('a chunk shorter than asked fails the transfer and the error is cut to 500 characters', async (env) => {
  const r = await inputRig(env)
  const agent = await r.start('mac', [snap('t1', { sessionId: SID_A })], { fileGet: () => ({ data: Buffer.from([1]).toString('base64') }) })
  agent.send(offer(5, { fileId: 'f4' }))
  await until(() => r.commands('mac', 'fileDone').length === 1)
  expect(r.commands('mac', 'fileDone')[0]?.args).toEqual({ fileId: 'f4', ok: false, error: 'file changed while sending' })
  expect(await r.all('t1@mac')).toEqual([])
  const long = await inputRig(env)
  const second = await long.start('mac', [snap('t1', { sessionId: SID_A })], { fileGet: () => ({ data: Buffer.from([1, 2, 3, 4, 5]).toString('base64') }) })
  Object.assign(long.store.files, { put: () => Promise.reject(new Error('x'.repeat(900))) })
  second.send(offer(5, { fileId: 'f5' }))
  await until(() => long.commands('mac', 'fileDone').length === 1)
  expect(String(long.commands('mac', 'fileDone')[0]?.args.error)).toBe('x'.repeat(500))
})

eachStore('uploadFile returns the id of the file message and stamps its origin', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const result = await upload(r, new Uint8Array([1, 2]), { name: 'a.txt', image: false, origin: 'telegram' })
  if (!result.ok || result.messageId === undefined) throw new Error('no message id')
  const stored = await r.store.messages.get(result.messageId)
  expect(stored?.blocks[0]?.type).toBe('file')
  expect(stored?.origin).toBe('telegram')
})

eachStore('a refused upload carries no message id', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const refused = await upload(r, new Uint8Array(FILE_PUT_MAX_BYTES + 1))
  expect(refused).toEqual({ ok: false, code: 'file_too_large', params: { max: FILE_PUT_MAX_BYTES } })
})

eachStore('sendFiles puts several stored files into one message and reaches the session as one text with the caption last', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const conversationId = r.conversation('t1@mac')
  const photo = await r.store.files.put(new Uint8Array([1, 2]), 'a.jpg', 'image/jpeg')
  const notes = await r.store.files.put(new Uint8Array([3]), 'b.txt', 'text/plain')
  const result = await r.input.intents.sendFiles({ type: 'sendFiles', conversationId, fileIds: [photo.fileId, notes.fileId], caption: 'both' }, 'web')
  expect(result.ok).toBe(true)
  const messages = await r.all('t1@mac')
  expect(messages[0]?.blocks).toEqual([
    { type: 'file', ...photo, caption: 'both' },
    { type: 'file', ...notes },
  ])
  expect(messages.map((m) => m.blocks.length)).toEqual([2, 2])
  expect(filePuts(r).map((c) => c.args.name)).toEqual(['a.jpg', 'b.txt'])
  expect(r.commands('mac', 'inbound').map((c) => c.args.text)).toEqual([
    'Sent an image: /inbox/saved-file.png\nSent a file: /inbox/saved-file.png\nCaption: both',
  ])
})

eachStore('sendFiles with an unknown file is refused and writes nothing', async (env) => {
  const r = await inputRig(env)
  await r.start('mac', [snap('t1', { sessionId: SID_A })])
  const intent = { type: 'sendFiles' as const, conversationId: r.conversation('t1@mac'), fileIds: ['01H00000000000000000000009'] }
  expect(await r.input.intents.sendFiles(intent, 'web')).toEqual({ ok: false, code: 'action_stale' })
  expect(await r.all('t1@mac')).toEqual([])
  expect(filePuts(r)).toEqual([])
})
