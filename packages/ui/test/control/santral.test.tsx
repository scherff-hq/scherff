import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent } from '@testing-library/react'
import { act } from 'react'
import { applyEvent, en, setUiLocale, tr } from '@scherff/client'
import { message } from '../../../client/test/support'
import { act as listAct, conversation, rig as listRig } from '../list/support'
import { controlRig, dashboard, flush, session, ulid, openMore } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const CONTROL = ulid(2)
const ask = { id: 'act1', label: { text: 'Trust' }, action: { type: 'message.dismiss' as const, messageId: ulid(20) } }

type Rig = Awaited<ReturnType<typeof controlRig>>

function post(rig: Rig, n: number, extra: Parameters<typeof message>[2] = {}): void {
  rig.update(() => {
    applyEvent(rig.state, { type: 'message.created', seq: n, at: 1, message: message(n, CONTROL, { author: { kind: 'system' }, ...extra }) })
  })
}

const feedIds = (rig: Rig): string[] => rig.all('feed-item').map((node) => node.getAttribute('data-id') ?? '')

test('the santral has a visible close button that closes it and returns focus to the open button', async () => {
  const rig = await controlRig()
  expect(rig.one('santral-close').getAttribute('aria-label')).toBe(en['control.close'])
  rig.press('santral-close')
  expect(rig.all('santral').length).toBe(0)
  expect(document.activeElement).toBe(rig.one('ctl-open'))
})

test('the close button is labelled in turkish too', async () => {
  const rig = await controlRig({ locale: 'tr' })
  expect(rig.one('santral-close').getAttribute('aria-label')).toBe(tr['control.close'])
})

test('escape closes the santral and focuses the open button, but escape inside a nested dialog leaves it open', async () => {
  const rig = await controlRig()
  const inner = document.createElement('div')
  inner.setAttribute('role', 'dialog')
  rig.one('control').append(inner)
  act(() => {
    inner.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  expect(rig.all('santral').length).toBe(1)
  act(() => {
    rig.one('santral').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  expect(rig.all('santral').length).toBe(0)
  expect(document.activeElement).toBe(rig.one('ctl-open'))
})

const escapeOnBody = (): void => {
  act(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
}

const escapeOn = (node: HTMLElement): void => {
  act(() => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
}

test('escape without focus goes from a section back to the cards and the next escape closes the santral', async () => {
  const rig = await controlRig({ section: 'quota' })
  escapeOnBody()
  expect(rig.all('santral-back').length).toBe(0)
  expect(rig.all('santral-card').length).toBeGreaterThan(0)
  escapeOnBody()
  expect(rig.all('santral').length).toBe(0)
})

test('escape with the focus inside a section goes back to the cards and the next escape closes the santral', async () => {
  const rig = await controlRig({ section: 'quota' })
  escapeOn(rig.one('santral-back'))
  expect(rig.all('santral-back').length).toBe(0)
  expect(rig.all('santral-card').length).toBeGreaterThan(0)
  escapeOn(rig.one('santral'))
  expect(rig.all('santral').length).toBe(0)
})

test('escape without focus leaves the santral open while a window is open over it', async () => {
  const rig = await controlRig()
  rig.press('ctl-new')
  await flush()
  escapeOnBody()
  expect(rig.all('santral').length).toBe(1)
})

test('leaving the santral for a conversation does not take the focus back', async () => {
  const rig = await controlRig({ section: 'sessions' })
  rig.press('session')
  expect(rig.all('santral').length).toBe(0)
  expect(document.activeElement).not.toBe(rig.one('ctl-open'))
})

test('control messages are shown after opening the pending strip with working action buttons', async () => {
  const rig = await controlRig({ history: [message(10, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })] })
  await flush()
  expect(rig.text('santral-pending-text')).toBe(en['control.pending'].replace('{count}', '1'))
  expect(rig.all('feed').length).toBe(0)
  await rig.show('feed')
  const follows = (before: HTMLElement, after: HTMLElement): boolean => (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  expect(follows(rig.one('santral-head'), rig.one('feed'))).toBe(true)
  expect(rig.all('feed-item').length).toBe(1)
  const button = rig.one('feed').querySelector<HTMLElement>('[data-testid=action]')
  if (button === null) throw new Error('no action button')
  rig.press(button)
  await flush()
  expect(rig.fake.calls.filter((call) => (call.body as { type?: string } | undefined)?.type === 'invokeAction')).toHaveLength(1)
})

test('the feed has a field that sends text into the control conversation', async () => {
  const rig = await controlRig({ history: [message(10, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })] })
  await flush()
  await rig.show('feed')
  const field = rig.one('santral-reply-input')
  rig.update(() => {
    fireEvent.change(field, { target: { value: 'typed name' } })
  })
  rig.press('santral-reply-send')
  await flush()
  const sent = rig.fake.calls.filter((call) => call.method === 'POST' && call.path === 'intent' && (call.body as { type?: string }).type === 'userMessage')
  expect(sent.map((call) => call.body)).toMatchObject([{ type: 'userMessage', conversationId: CONTROL, text: 'typed name' }])
})

test('the feed keeps messages that need an answer and only the latest of the rest', async () => {
  const rig = await controlRig({
    history: [
      message(10, CONTROL, { author: { kind: 'system' } }),
      message(11, CONTROL, { author: { kind: 'system' }, actions: [[ask]] }),
      message(12, CONTROL, { author: { kind: 'system' } }),
      message(13, CONTROL, { author: { kind: 'system' } }),
    ],
  })
  await flush()
  await rig.show('feed')
  expect(feedIds(rig)).toEqual([ulid(11), ulid(13)])
  post(rig, 14)
  expect(feedIds(rig)).toEqual([ulid(11), ulid(14)])
  rig.update(() => {
    applyEvent(rig.state, { type: 'message.updated', seq: 15, at: 1, message: message(11, CONTROL, { author: { kind: 'system' }, actions: [] }) })
  })
  expect(feedIds(rig)).toEqual([ulid(14)])
})

test('a new control message scrolls into view while the santral is open', async () => {
  const rig = await controlRig({ section: 'feed', history: [message(29, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })] })
  await flush()
  const scrolled: Element[] = []
  const proto = HTMLElement.prototype as unknown as { scrollIntoView: () => void }
  const original = proto.scrollIntoView
  proto.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
  post(rig, 30, { actions: [[ask]] })
  proto.scrollIntoView = original
  expect(scrolled.some((el) => el.getAttribute('data-id') === ulid(30))).toBe(true)
})

test('messages already in the feed when the santral opens do not scroll it', async () => {
  const rig = await controlRig({ open: false, history: [message(30, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })] })
  const proto = HTMLElement.prototype as unknown as { scrollIntoView: () => void }
  const original = proto.scrollIntoView
  const scrolled: Element[] = []
  proto.scrollIntoView = function (this: Element) {
    scrolled.push(this)
  }
  try {
    rig.press('ctl-open')
    await flush()
    expect(rig.all('feed-item').length).toBe(0)
    await rig.show('feed')
    expect(rig.all('feed-item').length).toBe(1)
    expect(scrolled).toEqual([])
  } finally {
    proto.scrollIntoView = original
  }
})

test('only control messages with actions or notify badge the closed santral, and opening it clears the badge', async () => {
  const rig = await controlRig({ open: false })
  await flush()
  post(rig, 30)
  expect(rig.all('cbadge').length).toBe(0)
  post(rig, 31, { actions: [[ask]] })
  expect(rig.text('cbadge')).toBe('1')
  post(rig, 32, { notify: true })
  expect(rig.text('cbadge')).toBe('2')
  rig.press('ctl-open')
  await flush()
  expect(rig.all('cbadge').length).toBe(0)
  const mark = rig.fake.calls.find((call) => (call.body as { type?: string } | undefined)?.type === 'readMark')
  expect(mark?.body).toEqual({ type: 'readMark', conversationId: CONTROL, messageId: ulid(32) })
  rig.update(() => {
    applyEvent(rig.state, { type: 'conversation.read', seq: 40, at: 1, conversationId: CONTROL, messageId: ulid(32) })
  })
  rig.press('santral-close')
  expect(rig.all('cbadge').length).toBe(0)
})

test('the tab alert fires for actionable control messages only', () => {
  const rig = listRig({ conversations: [conversation(1), conversation(2, { kind: 'control' })] })
  rig.away.value = true
  const alertWord = en['alert.new_message'].replace('{title}: ', '')
  listAct(() => {
    applyEvent(rig.state, { type: 'message.created', seq: 30, at: 1, message: message(30, CONTROL, { author: { kind: 'system' } }) })
  })
  expect(document.title).not.toContain(alertWord)
  expect(rig.timers.delays).toEqual([])
  listAct(() => {
    applyEvent(rig.state, { type: 'message.created', seq: 31, at: 1, message: message(31, CONTROL, { author: { kind: 'system' }, actions: [[ask]] }) })
  })
  expect(document.title).toContain(alertWord)
})

test('a pending close question survives dashboard updates', async () => {
  const rig = await controlRig({ section: 'sessions' })
  openMore(rig, rig.one('session-row'))
  rig.press('session-close')
  expect(rig.all('close-confirm').length).toBe(1)
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 50, at: 1, state: dashboard({ sessions: [session(1, { status: 'busy' })] }) })
  })
  expect(rig.all('close-confirm').length).toBe(1)
  rig.press('close-confirm-cancel')
  rig.update(() => {
    applyEvent(rig.state, { type: 'dashboard.updated', seq: 51, at: 1, state: dashboard({ sessions: [session(1)] }) })
  })
  expect(rig.all('close-confirm').length).toBe(0)
})

test('a plain notice that was already read is gone when the santral opens again, a question stays', async () => {
  const rig = await controlRig()
  await flush()
  post(rig, 30, { actions: [[ask]] })
  post(rig, 31)
  await rig.show('feed')
  expect(feedIds(rig)).toEqual([ulid(30), ulid(31)])
  rig.update(() => {
    applyEvent(rig.state, { type: 'conversation.read', seq: 40, at: 1, conversationId: CONTROL, messageId: ulid(31) })
  })
  expect(feedIds(rig)).toEqual([ulid(30), ulid(31)])
  rig.press('santral-close')
  rig.press('ctl-open')
  await flush()
  await rig.show('feed')
  expect(feedIds(rig)).toEqual([ulid(30)])
})

test('the phone santral starts below the status bar and clear of the side navigation bar', async () => {
  const rig = await controlRig({ width: 390, insets: { top: 28, left: 10, right: 20, bottom: 14 } })
  const layer = getComputedStyle(rig.one('santral'))
  expect([layer.paddingTop, layer.paddingLeft, layer.paddingRight, layer.paddingBottom]).toEqual(['28px', '10px', '20px', '14px'])
})

test('the pending count is only the messages that still have action buttons and drops to nothing once the action is cleared', async () => {
  const done = { type: 'notice' as const, code: 'provider_login_ok' as const, params: { provider: 'Gemini', machine: 'mac' } }
  const offer = message(10, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })
  const rig = await controlRig({ history: [offer, message(11, CONTROL, { author: { kind: 'system' }, blocks: [done] })] })
  await flush()
  expect(rig.text('santral-pending-text')).toBe(en['control.pending'].replace('{count}', '1'))
  rig.update(() => {
    applyEvent(rig.state, { type: 'message.updated', seq: 20, at: 2, message: { ...offer, actions: [] } })
  })
  expect(rig.all('santral-pending').length).toBe(0)
})

test('a new message without action buttons does not raise the pending count', async () => {
  const rig = await controlRig({ history: [message(10, CONTROL, { author: { kind: 'system' }, actions: [[ask]] })] })
  await flush()
  post(rig, 30)
  expect(rig.text('santral-pending-text')).toBe(en['control.pending'].replace('{count}', '1'))
})
