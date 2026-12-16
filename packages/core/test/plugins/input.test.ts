import { describe, expect } from 'bun:test'
import { FILE_PUT_MAX_BYTES } from '@scherff/protocol'
import type { Conversation, FileRef, Ulid } from '@scherff/sdk'
import { FakePlugin } from '../support/fake-plugin'
import { until } from '../support/helpers'
import { eachStore } from '../support/stores'
import { live } from '../control/support'
import { hostRig } from './support'
import type { HostRig } from './support'

interface Seen {
  texts: { conversation: Ulid; text: string; messageId: Ulid }[]
  files: { conversation: Ulid; file: FileRef; caption: string | undefined; messageId: Ulid }[]
  claims: string[]
}

async function started(r: HostRig, id: string, claim: (text: string) => boolean = () => false): Promise<{ plugin: FakePlugin; seen: Seen }> {
  const plugin = new FakePlugin(id)
  await r.host.start([], [plugin])
  const seen: Seen = { texts: [], files: [], claims: [] }
  plugin.handle.hooks({
    onUserMessage: (conversation: Conversation, text, messageId) => {
      seen.texts.push({ conversation: conversation.id, text, messageId })
    },
    onUserFile: (conversation: Conversation, file, caption, messageId) => {
      seen.files.push({ conversation: conversation.id, file, caption, messageId })
    },
    claimControlText: (text) => {
      seen.claims.push(text)
      return claim(text)
    },
  })
  return { plugin, seen }
}

const say = (r: HostRig, conversationId: Ulid, text: string) => r.intent({ type: 'userMessage', conversationId, text })

const upload = (r: HostRig, conversationId: Ulid, bytes: Uint8Array<ArrayBuffer>, caption?: string) =>
  r.intent({ type: 'uploadFile', conversationId, name: 'note.txt', bytes, image: false, ...(caption === undefined ? {} : { caption }) })

async function messagesOf(r: HostRig, id: Ulid) {
  return r.store.messages.page(id, { limit: 50 })
}

describe('plugin input hooks', () => {
  eachStore('owner text in a plugin conversation is stored once with its origin and reaches only the owning plugin', async (env) => {
    const r = await hostRig(env)
    const a = await started(r, 'alpha')
    const b = await started(r, 'beta')
    const topic = await a.plugin.handle.conversations.open({ title: 'Topic' })
    const result = await r.backend.send({ type: 'userMessage', conversationId: topic.id, text: 'hello' }, 'web')
    expect(result.ok).toBe(true)
    const stored = await messagesOf(r, topic.id)
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ author: { kind: 'user' }, origin: 'web', blocks: [{ type: 'markdown', text: 'hello' }] })
    expect(a.seen.texts).toEqual([{ conversation: topic.id, text: 'hello', messageId: stored[0]?.id ?? '' }])
    expect(result).toEqual({ ok: true, messageId: stored[0]?.id ?? '' })
    expect(b.seen.texts).toEqual([])
    expect(a.seen.claims).toEqual([])
    expect(b.seen.claims).toEqual([])
    await r.host.stop()
  })

  eachStore('a plugin conversation whose plugin has no hook answers not_supported but keeps the text', async (env) => {
    const r = await hostRig(env)
    const plugin = new FakePlugin('quiet')
    await r.host.start([], [plugin])
    const topic = await plugin.handle.conversations.open({ title: 'Topic' })
    expect(await say(r, topic.id, 'hi')).toEqual({ ok: false, code: 'not_supported' })
    expect(await messagesOf(r, topic.id)).toHaveLength(1)
    await r.host.stop()
  })

  eachStore('a throwing text hook is logged under the plugin and answered with the generic failure', async (env) => {
    const r = await hostRig(env)
    const { plugin } = await started(r, 'alpha')
    plugin.handle.hooks({
      onUserMessage: () => {
        throw new Error('hook failed')
      },
    })
    const topic = await plugin.handle.conversations.open({ title: 'Topic' })
    expect(await say(r, topic.id, 'hi')).toEqual({ ok: false, code: 'internal' })
    expect(r.scoped.filter((l) => l.scope === 'plugin:alpha')).toHaveLength(1)
    await r.host.stop()
  })

  eachStore('a file in a plugin conversation is stored and the hook gets the file reference and caption', async (env) => {
    const r = await hostRig(env)
    const { plugin, seen } = await started(r, 'alpha')
    const topic = await plugin.handle.conversations.open({ title: 'Topic' })
    const result = await upload(r, topic.id, new Uint8Array([1, 2, 3]), 'see this')
    const stored = await messagesOf(r, topic.id)
    expect(stored).toHaveLength(1)
    const block = stored[0]?.blocks[0]
    if (block?.type !== 'file') throw new Error('no file block')
    expect(block).toMatchObject({ name: 'note.txt', size: 3, caption: 'see this' })
    expect(result).toEqual({ ok: true, messageId: stored[0]?.id ?? '' })
    expect(seen.files).toHaveLength(1)
    expect(seen.files[0]).toMatchObject({ conversation: topic.id, caption: 'see this', messageId: stored[0]?.id })
    expect(seen.files[0]?.file).toMatchObject({ fileId: block.fileId, name: 'note.txt', size: 3 })
    expect((await r.store.files.read(block.fileId))?.bytes).toEqual(new Uint8Array([1, 2, 3]))
    await r.host.stop()
  })

  eachStore('a file over the limit is refused before the hook runs and a file without a hook is not supported', async (env) => {
    const r = await hostRig(env)
    const { plugin, seen } = await started(r, 'alpha')
    const topic = await plugin.handle.conversations.open({ title: 'Topic' })
    expect(await upload(r, topic.id, new Uint8Array(FILE_PUT_MAX_BYTES + 1))).toEqual({
      ok: false,
      code: 'file_too_large',
      params: { max: FILE_PUT_MAX_BYTES },
    })
    expect(seen.files).toEqual([])
    expect(await messagesOf(r, topic.id)).toEqual([])
    const quiet = new FakePlugin('quiet')
    await r.host.start([], [quiet])
    const other = await quiet.handle.conversations.open({ title: 'Other' })
    expect(await upload(r, other.id, new Uint8Array([1]))).toEqual({ ok: false, code: 'not_supported' })
    await r.host.stop()
  })

  eachStore('control text is offered only while a plugin claims it, is consumed and never stored', async (env) => {
    const r = await hostRig(env)
    let pending = false
    const { seen } = await started(r, 'alpha', () => pending)
    const control = await r.control.chat.conversationId()
    expect(await say(r, control, 'plain')).toEqual({ ok: false, code: 'not_supported' })
    const before = (await messagesOf(r, control)).length
    pending = true
    expect(await say(r, control, 'the answer')).toEqual({ ok: true, consumed: true })
    expect(seen.claims).toEqual(['plain', 'the answer'])
    const texts = (await messagesOf(r, control)).flatMap((m) => m.blocks).filter((b) => b.type === 'markdown')
    expect(texts.map((b) => b.text)).not.toContain('the answer')
    expect((await messagesOf(r, control)).length).toBe(before)
    await r.host.stop()
  })

  eachStore('a throwing claim is logged and skipped so the next plugin may claim', async (env) => {
    const r = await hostRig(env)
    const first = await started(r, 'alpha')
    first.plugin.handle.hooks({
      claimControlText: () => {
        throw new Error('claim failed')
      },
    })
    await started(r, 'beta', () => true)
    const control = await r.control.chat.conversationId()
    expect(await say(r, control, 'x')).toEqual({ ok: true, consumed: true })
    expect(r.scoped.filter((l) => l.scope === 'plugin:alpha')).toHaveLength(1)
    await r.host.stop()
  })

  eachStore('a login code goes to core first and never reaches a plugin claim', async (env) => {
    const r = await hostRig(env)
    await r.up('mac')
    const { seen } = await started(r, 'alpha', () => true)
    await r.act({ type: 'account.loginStart', machineId: 'mac', provider: 'claude' })
    r.agents.mac?.send({ type: 'login', event: { kind: 'url', url: 'https://example.test/login' } })
    await until(async () => (await r.notices()).some((n) => n.code === 'login_link'))
    const control = await r.control.chat.conversationId()
    const result = await say(r, control, 'code-123')
    expect(result).toEqual({ ok: true, consumed: true })
    expect(r.commands('mac', 'loginCode')).toEqual([{ name: 'loginCode', args: { code: 'code-123' } }])
    expect(seen.claims).toEqual([])
    await r.host.stop()
  })

  eachStore('a session conversation never reaches a plugin hook', async (env) => {
    const r = await hostRig(env)
    const { seen } = await started(r, 'alpha', () => true)
    await r.up('mac', { sessions: [live('t1')] })
    const id = r.conversation('t1@mac')
    await say(r, id, 'to the session')
    expect(seen.texts).toEqual([])
    expect(seen.claims).toEqual([])
    await r.host.stop()
  })
})
