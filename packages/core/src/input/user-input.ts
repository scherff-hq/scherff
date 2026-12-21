import type { ActionButton, Block, Conversation, FileRef, Intent, IntentResult, Ulid } from '@scherff/sdk'
import type { HubSession } from '../sessions/directory'
import { inboundFilesText, noteSaved, putFile, mimeOf, tooLarge } from './files-in'
import type { HeldQueue } from './held-queue'
import { inputVerdict, inSerial, liveSession, OK, refuse, markDelivered, resumeOffer, say, sendInbound } from './common'
import type { InputDeps } from './common'

function withId(result: IntentResult, messageId: Ulid): IntentResult {
  return result.ok ? { ok: true, messageId } : result
}

function unattendedRefusal(s: HubSession): IntentResult | undefined {
  const verdict = inputVerdict(s)
  if (verdict === 'awaiting') return refuse('awaiting_answer')
  return verdict === 'ended' ? refuse('alarm_session_not_live') : undefined
}

type Typed<T extends Intent['type']> = Extract<Intent, { type: T }>

interface Incoming {
  name: string
  bytes: Uint8Array
  image: boolean
  ref: () => Promise<FileRef>
}

async function refsOf(files: Incoming[]): Promise<FileRef[]> {
  const refs: FileRef[] = []
  for (const file of files) refs.push(await file.ref())
  return refs
}

function fileBlocks(refs: FileRef[], caption: string | undefined): Block[] {
  return refs.map((ref, at) => ({ type: 'file', ...ref, ...(at === 0 && caption !== undefined ? { caption } : {}) }))
}

export interface InputExtension {
  text?(s: HubSession, text: string, messageId: Ulid): Promise<IntentResult | undefined>
  offer?(conversationId: Ulid): Promise<ActionButton[][] | undefined>
  command?(conversation: Conversation, text: string, messageId: Ulid, origin: string, clientKey?: string): Promise<IntentResult | undefined>
  other?(conversation: Conversation, text: string, messageId: Ulid): Promise<IntentResult | undefined>
  secret?(conversation: Conversation, text: string): Promise<IntentResult | undefined>
  file?(conversation: Conversation, file: FileRef, caption: string | undefined, messageId: Ulid): Promise<IntentResult | undefined>
}

export class UserInput {
  private readonly extensions: InputExtension[] = []

  constructor(
    private readonly deps: InputDeps,
    private readonly held: HeldQueue,
  ) {}

  extend(extension: InputExtension): void {
    this.extensions.push(extension)
  }

  async userMessage(intent: Typed<'userMessage'>, origin: string, unattended = false): Promise<IntentResult> {
    const { store, records } = this.deps
    const conversation = await store.conversations.get(intent.conversationId)
    if (conversation === undefined) return refuse('action_stale')
    const write = () =>
      records.createMessage({
        conversationId: conversation.id,
        author: { kind: 'user' },
        origin,
        ...(conversation.kind === 'session' ? { delivery: 'stored' as const } : {}),
        blocks: [{ type: 'markdown', text: intent.text }],
        ...(intent.replyTo === undefined ? {} : { replyTo: intent.replyTo }),
      })
    if (conversation.kind !== 'session') {
      const taken = await this.secret(conversation, intent.text)
      if (taken !== undefined) return taken
      const stored = await write()
      const command = await this.command(conversation, intent.text, stored.id, origin, intent.clientKey)
      if (command !== undefined) return { ...withId(command, stored.id), consumed: true }
      return withId(await this.elsewhere(conversation, intent.text, stored.id), stored.id)
    }
    const s = liveSession(this.deps.directory, conversation.id)
    if (s === undefined && unattended) return refuse('alarm_session_not_live')
    if (s === undefined) {
      const stored = await write()
      const command = await this.command(conversation, intent.text, stored.id, origin, intent.clientKey)
      if (command !== undefined) return withId(command, stored.id)
      await this.closed(conversation.id)
      return withId(OK, stored.id)
    }
    return inSerial(this.deps, s.key, async () => {
      if (unattended) {
        const refusal = unattendedRefusal(s)
        if (refusal !== undefined) return refusal
      }
      const stored = await write()
      const lateRefusal = unattended ? unattendedRefusal(s) : undefined
      if (lateRefusal !== undefined) {
        await this.deps.records.deleteMessage(stored.id)
        return lateRefusal
      }
      const command = await this.command(conversation, intent.text, stored.id, origin, intent.clientKey)
      if (command !== undefined) return withId(command, stored.id)
      return withId(await this.route(s, intent.text, stored.id), stored.id)
    })
  }

  async userEdit(intent: Typed<'userEdit'>): Promise<IntentResult> {
    const { store, records, clock } = this.deps
    const message = await store.messages.get(intent.messageId)
    if (message?.author.kind !== 'user') return refuse('action_stale')
    const s = liveSession(this.deps.directory, message.conversationId)
    const outcome = await inSerial(this.deps, s?.key ?? message.conversationId, async () => {
      const edited = await this.held.edit(message.conversationId, message.id, intent.text)
      return edited === 'gone' ? refuse('held_edit_gone') : OK
    })
    if (!outcome.ok) return outcome
    await records.updateMessage(message.id, { blocks: [{ type: 'markdown', text: intent.text }], editedAt: clock.now() })
    return OK
  }

  async uploadFile(intent: Typed<'uploadFile'>, origin: string): Promise<IntentResult> {
    const large = tooLarge(intent.bytes)
    if (large !== undefined) return large
    const { bytes, name, image } = intent
    const ref = () => this.deps.store.files.put(bytes, name, mimeOf(name))
    return this.files(intent.conversationId, [{ name, bytes, image, ref }], intent.caption, origin)
  }

  async sendFiles(intent: Typed<'sendFiles'>, origin: string): Promise<IntentResult> {
    const files: Incoming[] = []
    for (const fileId of intent.fileIds) {
      const content = await this.deps.store.files.read(fileId)
      if (content === undefined) return refuse('action_stale')
      const { bytes, name, mime } = content
      files.push({ name, bytes, image: mime.startsWith('image/'), ref: () => Promise.resolve({ fileId, name, size: bytes.byteLength, mime }) })
    }
    return this.files(intent.conversationId, files, intent.caption, origin)
  }

  private async files(conversationId: Ulid, files: Incoming[], caption: string | undefined, origin: string): Promise<IntentResult> {
    const conversation = await this.deps.store.conversations.get(conversationId)
    if (conversation?.kind === 'plugin') return this.pluginFiles(conversation, files, caption, origin)
    if (conversation?.kind !== 'session') return refuse('action_stale')
    const s = liveSession(this.deps.directory, conversation.id)
    if (s === undefined) {
      await this.closed(conversation.id)
      return OK
    }
    if (inputVerdict(s) === 'awaiting') return refuse('awaiting_answer')
    const saved: { path: string; image: boolean }[] = []
    for (const { name, bytes, image } of files) {
      const path = await putFile(this.deps, s, name, bytes)
      if (typeof path !== 'string') return path
      saved.push({ path, image })
    }
    const stored = await this.deps.records.createMessage({
      conversationId: conversation.id,
      author: { kind: 'user' },
      origin,
      delivery: 'stored',
      blocks: fileBlocks(await refsOf(files), caption),
    })
    return inSerial(this.deps, s.key, async () => {
      const verdict = inputVerdict(s)
      await noteSaved(
        this.deps,
        conversation.id,
        saved.map(({ path }) => path),
      )
      const failed = await sendInbound(this.deps, s, inboundFilesText(saved, caption))
      if (failed !== undefined) return failed
      await markDelivered(this.deps, [stored.id])
      if (verdict === 'busy')
        await say(this.deps, conversation.id, [
          { type: 'notice', code: 'queued', params: { provider: this.deps.directory.providers.providerLabel(s.machineId, s.provider) } },
        ])
      return withId(OK, stored.id)
    })
  }

  private async pluginFiles(conversation: Conversation, files: Incoming[], caption: string | undefined, origin: string): Promise<IntentResult> {
    const refs = await refsOf(files)
    const stored = await this.deps.records.createMessage({
      conversationId: conversation.id,
      author: { kind: 'user' },
      origin,
      blocks: fileBlocks(refs, caption),
    })
    for (const extension of this.extensions) {
      let result: IntentResult | undefined
      for (const [at, ref] of refs.entries()) {
        result = await extension.file?.(conversation, ref, at === 0 ? caption : undefined, stored.id)
        if (result?.ok !== true) break
      }
      if (result !== undefined) return withId(result, stored.id)
    }
    return refuse('not_supported')
  }

  async readMark(intent: Typed<'readMark'>): Promise<IntentResult> {
    const { store, records } = this.deps
    const message = await store.messages.get(intent.messageId)
    if (message?.conversationId !== intent.conversationId) return refuse('action_stale')
    await records.markRead(intent.conversationId, intent.messageId)
    return OK
  }

  async readMarkMany(intent: Typed<'readMarkMany'>): Promise<IntentResult> {
    const { store, records } = this.deps
    const valid = []
    for (const mark of intent.marks) {
      const message = await store.messages.get(mark.messageId)
      if (message?.conversationId === mark.conversationId) valid.push(mark)
    }
    await records.markReadMany(valid)
    return OK
  }

  private async closed(conversationId: Ulid): Promise<void> {
    for (const extension of this.extensions) {
      const rows = await extension.offer?.(conversationId)
      if (rows !== undefined) return resumeOffer(this.deps, conversationId, rows)
    }
    return resumeOffer(this.deps, conversationId)
  }

  private async secret(conversation: Conversation, text: string): Promise<IntentResult | undefined> {
    for (const extension of this.extensions) {
      const result = await extension.secret?.(conversation, text)
      if (result !== undefined) return { ...result, consumed: true }
    }
    return undefined
  }

  private async command(conversation: Conversation, text: string, messageId: Ulid, origin: string, clientKey?: string): Promise<IntentResult | undefined> {
    for (const extension of this.extensions) {
      const result = await extension.command?.(conversation, text, messageId, origin, clientKey)
      if (result !== undefined) return result
    }
    return undefined
  }

  private async elsewhere(conversation: Conversation, text: string, messageId: Ulid): Promise<IntentResult> {
    for (const extension of this.extensions) {
      const result = await extension.other?.(conversation, text, messageId)
      if (result !== undefined) return result
    }
    return refuse('not_supported')
  }

  private async route(s: HubSession, text: string, messageId: string): Promise<IntentResult> {
    const verdict = inputVerdict(s)
    if (verdict === 'awaiting') return this.answer(s, text, messageId)
    if (verdict === 'busy') return this.hold(s, text, messageId)
    if (verdict === 'ok' && !this.deps.isOnline(s.machineId)) return this.holdOffline(s, text, messageId)
    if (verdict === 'ended' || s.conversationId === undefined) {
      if (s.conversationId !== undefined) await this.closed(s.conversationId)
      return OK
    }
    const failed = await sendInbound(this.deps, s, text)
    if (failed !== undefined) return failed
    await markDelivered(this.deps, [messageId])
    return OK
  }

  private async answer(s: HubSession, text: string, messageId: string): Promise<IntentResult> {
    if (s.status === 'awaiting_answer') {
      for (const extension of this.extensions) {
        const result = await extension.text?.(s, text, messageId)
        if (result !== undefined) return result
      }
    }
    return refuse('awaiting_answer')
  }

  private async holdOffline(s: HubSession, text: string, messageId: string): Promise<IntentResult> {
    const result = await this.hold(s, text, messageId)
    if (result.ok && s.conversationId !== undefined) await say(this.deps, s.conversationId, [{ type: 'notice', code: 'ask_queued' }])
    return result
  }

  private async hold(s: HubSession, text: string, messageId: string): Promise<IntentResult> {
    const added = await this.held.add(s, text, messageId)
    return added === 'full' ? refuse('held_full', { max: this.deps.queue.maxEntries }) : OK
  }
}
