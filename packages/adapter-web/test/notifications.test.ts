import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { Message } from '@scherff/sdk'
import type { Notification } from '@scherff/client/schemas'
import { createFolders } from '../src/server/prefs/folders'
import { createPlacements } from '../src/server/prefs/placements'
import { createPrefs } from '../src/server/prefs/prefs'
import { createNotifier } from '../src/server/notifications/notifier'
import { cleanRigs, conversation, fakeCore, message, ulid } from '@scherff/sdk/testing'
import type { FakeCore } from '@scherff/sdk/testing'

afterEach(cleanRigs)

const DAY = 86_400_000

function agent(n: number, conversationId: string, text: string, extra: Partial<Message> = {}): Message {
  return { ...message(n, conversationId, text), author: { kind: 'session' }, ...extra }
}

async function setup(prepare: (core: FakeCore) => void = () => undefined, retentionMs = 30 * DAY, clock = { now: 1_000 }) {
  const core = fakeCore()
  core.conversations = [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Santral', kind: 'control' })]
  prepare(core)
  const placements = createPlacements(core.ctx.kv)
  const folders = createFolders(core.ctx.kv, placements)
  const prefs = createPrefs(core.ctx.kv)
  const pushed: Notification[] = []
  const notifier = createNotifier({
    ctx: core.ctx,
    folders,
    placements,
    prefs,
    retentionMs,
    now: () => clock.now,
    push: (frame) => {
      if (frame.kind === 'notification') pushed.push(frame.notification)
    },
  })
  await notifier.start()
  return { core, folders, placements, prefs, notifier, pushed, clock }
}

async function settled(): Promise<void> {
  await Bun.sleep(30)
}

describe('creating notifications', () => {
  test('an agent reply creates a notification carrying the conversation title and a preview and pushes it', async () => {
    const { core, notifier, pushed } = await setup()
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'The build finished\nsecond line') })
    await settled()
    const expected = {
      id: ulid(10),
      kind: 'reply' as const,
      conversationId: ulid(1),
      folderId: null,
      messageId: ulid(10),
      title: 'Demo',
      preview: 'The build finished',
      createdAt: 10,
    }
    expect(await notifier.list()).toEqual([expected])
    expect(pushed).toEqual([expected])
  })

  test('the user own messages and deleted messages create nothing', async () => {
    const { core, notifier } = await setup()
    core.emit({ type: 'message.created', message: message(10, ulid(1), 'mine') })
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'gone', { deletedAt: 5 }) })
    await settled()
    expect(await notifier.list()).toEqual([])
  })

  test('a message in a muted folder or a folder inside a muted or hidden one creates nothing', async () => {
    const { core, notifier, folders, placements } = await setup()
    const outer = await folders.create('Quiet', null)
    const inner = await folders.create('Inside', outer?.id ?? null)
    await folders.update(outer?.id ?? '', { muted: true })
    await placements.place(ulid(1), inner?.id ?? '', 0)
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'muted') })
    await settled()
    expect(await notifier.list()).toEqual([])
    await folders.update(outer?.id ?? '', { muted: false, hidden: true })
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'hidden') })
    await settled()
    expect(await notifier.list()).toEqual([])
    await folders.update(outer?.id ?? '', { hidden: false })
    core.emit({ type: 'message.created', message: agent(12, ulid(1), 'audible') })
    await settled()
    expect((await notifier.list()).map((item) => [item.messageId, item.folderId])).toEqual([[ulid(12), inner?.id ?? null]])
  })

  test('only urgent control messages notify, and they ignore folders', async () => {
    const { core, notifier } = await setup()
    core.emit({ type: 'message.created', message: agent(10, ulid(2), 'quiet status') })
    core.emit({ type: 'message.created', message: agent(11, ulid(2), 'flagged', { notify: true }) })
    core.emit({
      type: 'message.created',
      message: agent(12, ulid(2), 'needs a choice', {
        actions: [[{ id: ulid(50), action: { type: 'session.keepOpen', conversationId: ulid(2) }, label: { text: 'OK' } }]],
      }),
    })
    await settled()
    expect((await notifier.list()).map((item) => [item.messageId, item.kind, item.title])).toEqual([
      [ulid(11), 'control_urgent', 'Santral'],
      [ulid(12), 'control_urgent', 'Santral'],
    ])
  })

  test('a message for an unknown conversation creates nothing and the same message twice creates one notification', async () => {
    const { core, notifier, pushed } = await setup()
    core.emit({ type: 'message.created', message: agent(10, ulid(99), 'orphan') })
    const twice = agent(11, ulid(1), 'once')
    core.emit({ type: 'message.created', message: twice })
    core.emit({ type: 'message.created', message: twice })
    await settled()
    expect((await notifier.list()).map((item) => item.messageId)).toEqual([ulid(11)])
    expect(pushed).toHaveLength(1)
  })

  test('a notice preview is written in the language chosen in the preferences', async () => {
    const { core, notifier, prefs } = await setup()
    const notice = { blocks: [{ type: 'notice', code: 'session_ended' }] as Message['blocks'] }
    core.emit({ type: 'message.created', message: agent(10, ulid(1), '', notice) })
    await settled()
    await prefs.set({ locale: 'tr' })
    core.emit({ type: 'message.created', message: agent(11, ulid(1), '', notice) })
    await settled()
    expect((await notifier.list()).map((item) => item.preview)).toEqual(['This session is closed.', 'Bu oturum kapalı.'])
  })

  test('creating notifications does not depend on the notifications switch', async () => {
    const { core, notifier, prefs } = await setup()
    await prefs.set({ notificationsEnabled: false })
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'still listed') })
    await settled()
    expect(await notifier.list()).toHaveLength(1)
  })
})

describe('keeping notifications', () => {
  test('records older than the retention time are removed when a new one arrives', async () => {
    const clock = { now: 1_000 }
    const { core, notifier } = await setup(() => undefined, 30 * DAY, clock)
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'old', { createdAt: 1_000 }) })
    await settled()
    clock.now = 1_000 + 31 * DAY
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'new', { createdAt: clock.now }) })
    await settled()
    expect((await notifier.list()).map((item) => item.messageId)).toEqual([ulid(11)])
  })

  test('the retention time comes from the setup and a shorter one prunes sooner', async () => {
    const clock = { now: 1_000 }
    const { core, notifier } = await setup(() => undefined, 2 * DAY, clock)
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'old', { createdAt: 1_000 }) })
    await settled()
    clock.now = 1_000 + 3 * DAY
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'new', { createdAt: clock.now }) })
    await settled()
    expect((await notifier.list()).map((item) => item.messageId)).toEqual([ulid(11)])
  })

  test('new messages close together do not read every stored notification again', async () => {
    const { core } = await setup()
    const lists = spyOn(core.ctx.kv, 'list')
    for (let n = 10; n < 15; n++) core.emit({ type: 'message.created', message: agent(n, ulid(1), 'reply') })
    await settled()
    expect(lists.mock.calls.filter(([prefix]) => prefix === 'notification:')).toEqual([])
  })

  test('a read notification is dropped after a day and an unread one stays', async () => {
    const clock = { now: 1_000 }
    const { core } = await setup(() => undefined, 30 * DAY, clock)
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'read', { createdAt: 1_000 }) })
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'unread', { createdAt: 1_000 }) })
    await settled()
    core.readState = [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 1 }]
    clock.now = 1_000 + 2 * DAY
    core.emit({ type: 'message.created', message: agent(12, ulid(1), 'new', { createdAt: clock.now }) })
    await settled()
    expect((await core.ctx.kv.list('notification:')).map((entry) => entry.key).sort()).toEqual([`notification:${ulid(11)}`, `notification:${ulid(12)}`])
  })

  test('starting again resumes after the last handled event and does not recreate or push old ones', async () => {
    const first = await setup()
    first.core.emit({ type: 'message.created', message: agent(10, ulid(1), 'before') })
    await settled()
    first.notifier.stop()
    const core = first.core
    const placements = createPlacements(core.ctx.kv)
    const pushed: Notification[] = []
    const again = createNotifier({
      ctx: core.ctx,
      folders: createFolders(core.ctx.kv, placements),
      placements,
      prefs: createPrefs(core.ctx.kv),
      retentionMs: 30 * DAY,
      now: () => 1_000,
      push: (frame) => {
        if (frame.kind === 'notification') pushed.push(frame.notification)
      },
    })
    await again.start()
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'after') })
    await settled()
    expect(pushed.map((item) => item.messageId)).toEqual([ulid(11)])
    expect((await again.list()).map((item) => item.messageId)).toEqual([ulid(10), ulid(11)])
  })

  test('replies already unread before the first start are listed, matching the unread counts, without being pushed', async () => {
    const { notifier, pushed } = await setup((core) => {
      core.messages = [agent(5, ulid(1), 'read already'), agent(10, ulid(1), 'first unread'), agent(11, ulid(1), 'second unread'), message(12, ulid(1), 'mine')]
      core.readState = [{ conversationId: ulid(1), readUpTo: ulid(5), unread: 2 }]
    })
    await settled()
    expect((await notifier.list()).map((item) => [item.messageId, item.kind, item.title, item.preview])).toEqual([
      [ulid(10), 'reply', 'Demo', 'first unread'],
      [ulid(11), 'reply', 'Demo', 'second unread'],
    ])
    expect(pushed).toEqual([])
  })

  test('unread history in muted folders, old unread history and non-urgent control cards stay out, urgent control cards come in', async () => {
    const clock = { now: 1_000 + 40 * DAY }
    const { notifier, folders, placements } = await setup(
      (core) => {
        core.conversations = [conversation(1, { title: 'Demo' }), conversation(2, { title: 'Santral', kind: 'control' }), conversation(3, { title: 'Quiet' })]
        core.messages = [
          agent(10, ulid(1), 'ancient', { createdAt: 1_000 }),
          agent(11, ulid(1), 'recent', { createdAt: clock.now }),
          agent(12, ulid(2), 'status', { createdAt: clock.now }),
          agent(13, ulid(2), 'flagged', { createdAt: clock.now, notify: true }),
          agent(14, ulid(3), 'muted', { createdAt: clock.now }),
        ]
        core.readState = [
          { conversationId: ulid(1), unread: 2 },
          { conversationId: ulid(2), unread: 2 },
          { conversationId: ulid(3), unread: 1 },
        ]
      },
      30 * DAY,
      clock,
    )
    const quiet = await folders.create('Quiet', null)
    await folders.update(quiet?.id ?? '', { muted: true })
    await placements.place(ulid(3), quiet?.id ?? '', 0)
    expect((await notifier.list()).map((item) => [item.messageId, item.kind])).toEqual([
      [ulid(11), 'reply'],
      [ulid(13), 'control_urgent'],
    ])
  })

  test('a notification whose message has been read is no longer listed', async () => {
    const { core, notifier } = await setup()
    core.emit({ type: 'message.created', message: agent(10, ulid(1), 'read') })
    core.emit({ type: 'message.created', message: agent(11, ulid(1), 'unread') })
    await settled()
    core.readState = [{ conversationId: ulid(1), readUpTo: ulid(10), unread: 1 }]
    expect((await notifier.list()).map((item) => item.messageId)).toEqual([ulid(11)])
  })

  test('listing reads the store as often for many unread messages as for one', async () => {
    async function readsFor(count: number): Promise<number> {
      const { core, notifier } = await setup((rig) => {
        rig.messages = Array.from({ length: count }, (_, index) => agent(10 + index, ulid(1), 'unread'))
        rig.readState = [{ conversationId: ulid(1), unread: count }]
      })
      const spies = [spyOn(core.ctx, 'conversations'), spyOn(core.ctx.kv, 'list'), spyOn(core.ctx.kv, 'get')]
      expect(await notifier.list()).toHaveLength(count)
      return spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)
    }
    expect(await readsFor(40)).toBe(await readsFor(1))
  })
})

describe('answers of the hub chat', () => {
  const answer = (n: number, text: string, notify: boolean): Message => agent(n, ulid(1), text, { author: { kind: 'plugin', plugin: 'chat' }, notify })

  test('an answer notifies once, when it is finished, with its final text', async () => {
    const { core, notifier, pushed } = await setup()
    core.emit({ type: 'message.created', message: answer(10, 'Half', false) })
    core.emit({ type: 'message.updated', message: answer(10, 'Half an ans', false) })
    await settled()
    expect(await notifier.list()).toEqual([])
    core.emit({ type: 'message.updated', message: answer(10, 'Whole answer', true) })
    core.emit({ type: 'message.updated', message: answer(10, 'Whole answer', true) })
    await settled()
    expect(pushed.map((item) => [item.messageId, item.preview])).toEqual([[ulid(10), 'Whole answer']])
  })

  test('an update of any other message still notifies nothing', async () => {
    const { core, notifier } = await setup()
    core.emit({ type: 'message.updated', message: agent(10, ulid(1), 'edited', { notify: true }) })
    await settled()
    expect(await notifier.list()).toEqual([])
  })
})
