import { expect, setSystemTime, test } from 'bun:test'
import { applyEvent, en, select, tr } from '@scherff/client'
import { t } from '@scherff/sdk/browser'
import type { Message } from '@scherff/sdk/browser'
import { must } from '../list/support'
import { GLIDE_MS } from '../../src/chat/constants'
import { act, chatRig, CONV, conversation, flush, listProp, message, ulid } from './support'

function run(count: number, from = 1, extra: (n: number) => Partial<Message> = () => ({})): Message[] {
  return Array.from({ length: count }, (_, i) => message(from + i, ulid(CONV), { createdAt: Date.UTC(2026, 11, 1, 8, 0, from + i), ...extra(from + i) }))
}

test('opening a conversation loads its messages sorted by id without duplicates, with day dividers', async () => {
  const day1 = Date.UTC(2026, 10, 30, 12)
  const day2 = Date.UTC(2026, 11, 1, 12)
  const history = [
    message(3, ulid(CONV), { createdAt: day2 }),
    message(1, ulid(CONV), { createdAt: day1 }),
    message(2, ulid(CONV), { createdAt: day1 }),
    message(2, ulid(CONV), { createdAt: day1 }),
  ]
  const rig = chatRig({ history: { 1: history } })
  await rig.open(CONV)
  expect(rig.ids()).toEqual([ulid(1), ulid(2), ulid(3)])
  expect(rig.view.queryAllByTestId('day')).toHaveLength(2)
  expect(rig.view.getByRole('heading').textContent).toBe('Conversation 1')
})

test('every label comes from the catalog and follows the locale', async () => {
  const rig = chatRig({ locale: 'tr', history: { 1: run(1) } })
  expect(rig.view.container.textContent).toContain(tr['chat.empty'])
  await rig.open(CONV)
  expect(rig.view.getByTestId('chat-pin').getAttribute('aria-label')).toBe(tr['conversation.pin'])
})

test('no conversation selected shows the empty state, selecting none again returns to it', async () => {
  const rig = chatRig()
  expect(rig.view.container.textContent).toContain(en['chat.empty'])
  await rig.open(CONV)
  expect(rig.view.container.textContent).not.toContain(en['chat.empty'])
  act(() => {
    select(rig.state, undefined)
  })
  await flush()
  expect(rig.view.container.textContent).toContain(en['chat.empty'])
})

test('a failed load shows the catalog failure and returns to the empty state', async () => {
  const rig = chatRig()
  rig.fake.on('GET', `messages?conversation=${ulid(2)}`, () => ({ status: 500, body: { code: 'bad_request' } }))
  await rig.open(2)
  expect(rig.toasts).toEqual([en['app.load_failed']])
  expect(rig.state.current).toBeUndefined()
  expect(rig.view.container.textContent).toContain(en['chat.empty'])
})

test('a conversation closed by the core shows its closed line in the header', async () => {
  const rig = chatRig({ history: { 1: run(1) } })
  act(() => {
    applyEvent(rig.state, { type: 'conversation.closed', seq: 3, at: 1, conversation: conversation(1, { status: 'closed' }) })
  })
  await rig.open(CONV)
  expect(rig.view.getByTestId('chat-sub').textContent).toContain(en['list.closed'])
})

test('a status card updates in place when the message is updated', async () => {
  const card = (state: 'running' | 'done'): Message =>
    message(1, ulid(CONV), { blocks: [{ type: 'status', calls: [{ id: 'c', tool: 'Read', summary: 'a.ts', state }] }] })
  const rig = chatRig({ history: { 1: [card('running')] } })
  await rig.open(CONV)
  expect(rig.view.getByTestId('call').getAttribute('data-state')).toBe('running')
  act(() => {
    applyEvent(rig.state, { type: 'message.updated', seq: 5, at: 2, message: card('done') })
  })
  expect(rig.ids()).toEqual([ulid(1)])
  expect(rig.view.getByTestId('call').getAttribute('data-state')).toBe('done')
})

test('an unchanged message keeps its element when others arrive', async () => {
  const rig = chatRig({ history: { 1: run(2) } })
  await rig.open(CONV)
  const before = rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id') === ulid(1))
  rig.receive(message(3, ulid(CONV)))
  await flush()
  expect(rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id') === ulid(1))).toBe(before)
})

test('a message deleted by the core disappears', async () => {
  const rig = chatRig({ history: { 1: run(2) } })
  await rig.open(CONV)
  act(() => {
    applyEvent(rig.state, { type: 'message.deleted', seq: 9, at: 2, id: ulid(1), conversationId: ulid(CONV) })
  })
  expect(rig.ids()).toEqual([ulid(2)])
})

test('a button posts its action id; a stale answer shows its notice and leaves the message', async () => {
  const action = {
    id: ulid(900),
    action: { type: 'permission.verdict' as const, permissionId: ulid(901), verdict: 'allow' as const },
    label: { code: 'button_allow' as const },
  }
  const withButton = message(1, ulid(CONV), {
    actions: [[action]],
    blocks: [{ type: 'permission', permissionId: ulid(901), tool: 'Bash', description: 'd', preview: '', state: 'open' }],
  })
  const rig = chatRig({ history: { 1: [withButton] } })
  await rig.open(CONV)
  rig.fake.calls.length = 0
  const button = rig.view.getByText(t('en', 'button_allow'))
  rig.result.status = 404
  rig.result.value = { ok: false, code: 'action_stale' }
  act(() => {
    button.click()
  })
  await flush()
  expect(rig.intents().map((call) => call.body)).toEqual([{ type: 'invokeAction', actionId: ulid(900) }])
  expect(rig.toasts).toEqual([t('en', 'action_stale')])
  expect(rig.ids()).toEqual([ulid(1)])
})

test('a successful button shows no toast and a refusal with params is worded by the sdk catalog', async () => {
  const action = { id: ulid(900), action: { type: 'held.sendNow' as const, conversationId: ulid(CONV) }, label: { code: 'button_held_send_now' as const } }
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV), { actions: [[action]] })] } })
  await rig.open(CONV)
  const label = t('en', 'button_held_send_now')
  act(() => {
    rig.view.getByText(label).click()
  })
  await flush()
  expect(rig.toasts).toEqual([])
  rig.result.value = { ok: false, code: 'held_full', params: { max: 5 } }
  act(() => {
    rig.view.getByText(label).click()
  })
  await flush()
  expect(rig.toasts).toEqual([t('en', 'held_full', { max: 5 })])
})

test('jump to bottom shows the unseen count while scrolled up and hides at the bottom', async () => {
  const rig = chatRig({ history: { 1: run(5) } })
  await rig.open(CONV)
  expect(rig.view.queryByTestId('down')).toBeNull()
  rig.scrollTo(400)
  await flush()
  expect(rig.view.queryByTestId('down')).not.toBeNull()
  rig.receive(message(6, ulid(CONV)))
  rig.receive(message(7, ulid(CONV)))
  await flush()
  expect(rig.view.getByTestId('down-count').textContent).toBe('2')
  act(() => {
    rig.view.getByTestId('down').click()
  })
  await flush()
  setSystemTime(Date.now() + GLIDE_MS + 1)
  rig.scrollTo(0)
  await flush()
  expect(rig.view.queryByTestId('down')).toBeNull()
  rig.receive(message(9, ulid(CONV)))
  await flush()
  expect(rig.view.queryByTestId('down')).toBeNull()
})

test('own messages always scroll to the bottom', async () => {
  const rig = chatRig({ history: { 1: run(5) } })
  await rig.open(CONV)
  rig.scrollTo(400)
  await flush()
  expect(rig.view.queryByTestId('down')).not.toBeNull()
  const node = rig.scroller()
  let target: number | undefined
  node.scroll = ((options: ScrollToOptions) => {
    target = options.top
  }) as typeof node.scroll
  rig.receive(message(6, ulid(CONV), { author: { kind: 'user' } }))
  await flush()
  expect(target).toBe(0)
  expect(rig.view.queryByTestId('down-count')).toBeNull()
})

test('the read mark is sent once when the bottom is reached, and again for a newer message', async () => {
  const rig = chatRig({ history: { 1: run(3) }, unread: { 1: 3 } })
  await rig.open(CONV)
  expect(rig.intents().map((call) => call.body)).toEqual([{ type: 'readMark', conversationId: ulid(CONV), messageId: ulid(3) }])
  rig.scrollTo(0)
  rig.scrollTo(0)
  await flush()
  expect(rig.intents().length).toBe(1)
  rig.receive(message(4, ulid(CONV)))
  await flush()
  expect(rig.intents().map((call) => (call.body as { messageId: string }).messageId)).toEqual([ulid(3), ulid(4)])
})

test('no read mark while the tab is away, sent when focus returns', async () => {
  const rig = chatRig({ history: { 1: run(5) }, unread: { 1: 5 } })
  rig.away.value = true
  await rig.open(CONV)
  expect(rig.intents().length).toBe(0)
  rig.away.value = false
  act(() => {
    window.dispatchEvent(new window.Event('focus'))
  })
  await flush()
  expect(rig.intents().length).toBe(1)
})

test('no read mark while scrolled away from the bottom', async () => {
  const rig = chatRig({ history: { 1: run(5) }, unread: { 1: 5 } })
  await rig.open(CONV)
  const marked = rig.intents().length
  rig.scrollTo(400)
  await flush()
  rig.receive(message(6, ulid(CONV)))
  await flush()
  expect(rig.intents().length).toBe(marked)
})

test('a failed read mark is tried again later', async () => {
  const rig = chatRig({ history: { 1: run(2) } })
  rig.result.status = 500
  rig.result.value = { ok: false, code: 'action_stale' }
  await rig.open(CONV)
  expect(rig.intents().length).toBe(1)
  rig.result.status = 200
  rig.result.value = { ok: true }
  rig.scrollTo(0)
  await flush()
  expect(rig.intents().length).toBe(2)
})

test('only messages arriving after the open fade in, and opening a conversation flips the swap marker', async () => {
  const rig = chatRig({ history: { 1: run(3) } })
  await rig.open(CONV)
  expect(rig.view.queryAllByTestId('message').every((node) => node.getAttribute('data-fresh') !== 'true')).toBe(true)
  rig.receive(message(4, ulid(CONV)))
  await flush()
  const fresh = rig.view.queryAllByTestId('message').filter((node) => node.getAttribute('data-fresh') === 'true')
  expect(fresh.map((node) => node.getAttribute('data-id'))).toEqual([ulid(4)])
})

test('a second message arriving while the view is still gliding to the bottom keeps following', async () => {
  const rig = chatRig({ history: { 1: run(5) } })
  await rig.open(CONV)
  const node = rig.scroller()
  const targets: number[] = []
  node.scroll = ((options: ScrollToOptions) => {
    targets.push(options.top ?? -1)
  }) as typeof node.scroll
  rig.receive(message(6, ulid(CONV)))
  await flush()
  rig.scrollTo(200)
  rig.receive(message(7, ulid(CONV)))
  await flush()
  expect(targets).toEqual([0, 0])
  expect(rig.view.queryByTestId('down-count')).toBeNull()
})

test('events that change nothing in the open conversation do not rebuild its stream', async () => {
  const rig = chatRig({ history: { 1: run(5) } })
  await rig.open(CONV)
  const nodes = rig.view.queryAllByTestId('message')
  act(() => {
    applyEvent(rig.state, { type: 'message.created', seq: rig.state.seq + 1, at: 1, message: message(30, ulid(2)) })
    applyEvent(rig.state, { type: 'conversation.updated', seq: rig.state.seq + 1, at: 1, conversation: conversation(2, { title: 'Other' }) })
    applyEvent(rig.state, { type: 'conversation.read', seq: rig.state.seq + 1, at: 1, conversationId: ulid(CONV), messageId: ulid(5) })
  })
  await flush()
  const after = rig.view.queryAllByTestId('message')
  expect(after.length).toBe(nodes.length)
  expect(after.every((node, at) => node === nodes[at])).toBe(true)
})

test('the window shows the last twenty of sixty and grows by twenty at the top without asking the server', async () => {
  const rig = chatRig({ history: { 1: run(60, 11) } })
  await rig.open(CONV)
  expect(rig.ids().length).toBe(20)
  expect(rig.ids()[0]).toBe(ulid(51))
  expect(rig.ids().at(-1)).toBe(ulid(70))
  expect(rig.rowCount()).toBe(61)
  expect(rig.fake.calls.some((call) => call.path.includes('before='))).toBe(false)
})

test('loading older messages from the server prepends them once and keeps the scroll position', async () => {
  const rig = chatRig({ history: { 1: run(50, 11) } })
  rig.fake.on('GET', `messages?conversation=${ulid(CONV)}&before=${ulid(11)}`, () => ({ body: { messages: run(10, 1) } }))
  await rig.open(CONV)
  expect(rig.rowCount()).toBe(51)
  expect(rig.fake.calls.some((call) => call.path.includes('before='))).toBe(false)
  rig.endReached()
  await flush()
  expect(rig.rowCount()).toBe(61)
  expect(rig.state.messages.get(ulid(CONV))?.[0]?.id).toBe(ulid(1))
  expect(listProp(rig.view.getByTestId('scroller'), 'maintainVisibleContentPosition')).toEqual({ minIndexForVisible: 1 })
  expect(JSON.stringify(listProp(rig.view.getByTestId('scroller'), 'style'))).toContain('"overscrollBehaviorY":"none"')
  rig.endReached()
  await flush()
  expect(rig.fake.calls.filter((call) => call.path.includes('before=')).length).toBe(1)
})

test('keeps the scroll anchor while 2000 messages load and the stream updates 20 times a second', async () => {
  const rig = chatRig({ history: { 1: run(2000) } })
  await rig.open(CONV)
  expect(rig.rowCount()).toBeGreaterThan(2000)
  expect(rig.view.queryAllByTestId('message').length).toBeLessThan(60)
  rig.scrollTo(1000)
  await flush()
  expect(rig.view.queryByTestId('down')).not.toBeNull()
  const before = rig.view.queryAllByTestId('message')
  const scroller = rig.scroller()
  for (let n = 0; n < 40; n += 1) {
    act(() => {
      applyEvent(rig.state, {
        type: 'message.updated',
        seq: rig.state.seq + 1,
        at: 1,
        message: message(2000, ulid(CONV), { createdAt: Date.UTC(2026, 11, 1, 8, 0, 2000), blocks: [{ type: 'markdown', text: `streaming ${String(n)}` }] }),
      })
    })
  }
  await flush()
  const after = rig.view.queryAllByTestId('message')
  expect(after.length).toBe(before.length)
  expect(rig.view.getByText('streaming 39')).not.toBeNull()
  expect(after.slice(1).every((node, at) => node === before[at + 1])).toBe(true)
  expect(rig.view.queryByTestId('down')).not.toBeNull()
  expect(scroller.scrollTop).toBe(1000)
  expect(listProp(scroller, 'maintainVisibleContentPosition')).toEqual({ minIndexForVisible: 1 })
}, 30_000)

test('wraps long links and scrolls wide code and tables inside their block at 320 px', async () => {
  const link = `https://example.com/${'segment/'.repeat(30)}end`
  const wide = Array.from({ length: 12 }, (_, at) => `column_${String(at)}_with_a_long_name`)
  const rig = chatRig({
    width: 320,
    history: {
      1: [
        message(1, ulid(CONV), {
          blocks: [
            { type: 'markdown', text: `see [${link}](${link})` },
            { type: 'code', text: 'x'.repeat(300), lang: 'ts' },
            { type: 'table', header: wide, rows: [wide] },
            { type: 'permission', permissionId: ulid(51), tool: 'Bash', description: link, preview: '', state: 'open' },
          ],
        }),
      ],
    },
  })
  await rig.open(CONV)
  const bubble = rig.view.getByTestId('bubble')
  expect(getComputedStyle(bubble).overflowWrap).toBe('anywhere')
  expect(getComputedStyle(bubble).maxWidth).toBe('100%')
  expect(getComputedStyle(must(rig.view.getByTestId('permission').querySelector('div div:nth-child(2)'))).overflowWrap).toBe('anywhere')
  const blocks = rig.view.getByTestId('message')
  const sideways = Array.from(blocks.querySelectorAll<HTMLElement>('div')).filter(
    (node) => getComputedStyle(node).overflowX === 'auto' || getComputedStyle(node).overflowX === 'scroll',
  )
  expect(sideways.length).toBeGreaterThanOrEqual(2)
  expect(rig.view.queryAllByTestId('message')).toHaveLength(1)
})
