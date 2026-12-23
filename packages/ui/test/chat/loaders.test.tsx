import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { applyBoot, en, MESSAGES_DEFAULT_LIMIT } from '@scherff/client'
import { ControlProvider } from '../../src/control/context'
import { ChatScreen } from '../../src/screens'
import type { PickedFile } from '../../src/host'
import { bootPayload } from '../support'
import { rig as listRig, rowOf, must } from '../list/support'
import { motion } from '../../src/theme/motion'
import { act, chatRig, CONV, conversation, flush, message, ulid } from './support'

const covered = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, motion.revealMs + 50)))

function rigOf(history: Record<number, ReturnType<typeof message>[]> = { 1: [message(1, ulid(CONV))] }) {
  return chatRig({ history })
}

const fetches = (rig: { fake: { calls: { path: string }[] } }, id: string): number =>
  rig.fake.calls.filter((call) => call.path.startsWith(`messages?conversation=${id}`)).length

test('opening a conversation shows message bubble skeletons until the messages arrive, then swaps them for the real stream', async () => {
  const rig = rigOf()
  const gate = rig.fake.hold('GET', `messages?conversation=${ulid(CONV)}`)
  await rig.open(CONV)
  expect(rig.view.queryAllByTestId('skeleton-bubble').length).toBeGreaterThan(1)
  gate.release()
  await flush()
  await covered()
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
  expect(rig.ids().length).toBe(1)
})

test('the skeleton is on screen at once with the header and composer, and it fades out over the stream', async () => {
  const rig = rigOf()
  const gate = rig.fake.hold('GET', `messages?conversation=${ulid(CONV)}`)
  await rig.open(CONV)
  expect(rig.view.getByTestId('chat-head')).toBeDefined()
  const skeleton = rig.view.getByTestId('bubble-skeleton')
  expect(getComputedStyle(skeleton).opacity).not.toBe('0')
  expect(getComputedStyle(skeleton).animationDelay).toBe('')
  gate.release()
  await flush()
  expect(rig.view.queryByTestId('stream-cover')).not.toBeNull()
  expect(getComputedStyle(rig.view.getByTestId('stream-cover')).animationDuration).toBe(`${String(motion.animations.chatCoverOut.duration)}ms`)
  await covered()
  expect(rig.view.queryByTestId('stream-cover')).toBeNull()
})

test('a conversation that is ready on the first frame opens with no cover and no fade', async () => {
  const rig = rigOf()
  await rig.open(CONV)
  await flush()
  await covered()
  await rig.open(2)
  await rig.open(CONV)
  expect(rig.view.queryByTestId('stream-cover')).toBeNull()
  expect(getComputedStyle(rig.view.getByTestId('stream-content')).animationDuration).toBe('')
})

test('a message that already arrived live shows at once while the newest page is still loading', async () => {
  const rig = rigOf({ 1: [message(1, ulid(CONV)), message(2, ulid(CONV))] })
  rig.receive(message(2, ulid(CONV)))
  const gate = rig.fake.hold('GET', `messages?conversation=${ulid(CONV)}`)
  await rig.open(CONV)
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
  expect(rig.ids().length).toBe(1)
  gate.release()
  await flush()
  expect(rig.ids().length).toBe(2)
})

test('a conversation that is already loaded opens without a skeleton', async () => {
  const rig = rigOf()
  await rig.open(CONV)
  await rig.open(2)
  await rig.open(CONV)
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
})

test('a failed load removes the skeleton', async () => {
  const rig = rigOf()
  rig.fake.on('GET', `messages?conversation=${ulid(CONV)}`, () => ({ status: 500, body: { code: 'bad_request' } }))
  await rig.open(CONV)
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
})

test('loading older messages shows a small spinner pill that does not move the stream', async () => {
  const page = Array.from({ length: MESSAGES_DEFAULT_LIMIT }, (_, at) => message(at + 11, ulid(CONV)))
  const rig = rigOf({ 1: page })
  const path = `messages?conversation=${ulid(CONV)}&before=${ulid(11)}`
  rig.fake.on('GET', path, () => ({ body: { messages: [message(1, ulid(CONV))] } }))
  await rig.open(CONV)
  expect(rig.view.queryByTestId('older')).toBeNull()
  const gate = rig.fake.hold('GET', path)
  rig.endReached()
  await flush()
  const pill = rig.view.getByTestId('older')
  expect(pill.querySelector('[data-testid="spinner"]')).not.toBeNull()
  expect(pill.getAttribute('aria-label')).toBe(en['app.loading'])
  expect(getComputedStyle(rig.view.getByTestId('pills')).position).toBe('absolute')
  gate.release()
  await flush()
  expect(rig.view.queryByTestId('older')).toBeNull()
})

test('hovering or pressing a conversation row fetches its newest page once so the later open needs no wait', async () => {
  const rig = listRig({
    conversations: [conversation(1), conversation(2)],
    extra: (
      <ControlProvider>
        <ChatScreen />
      </ControlProvider>
    ),
  })
  const path = `messages?conversation=${ulid(2)}`
  const gate = rig.fake.hold('GET', path)
  rig.fake.on('GET', path, () => ({ body: { messages: [message(2, ulid(2))] } }))
  const row = must(rowOf(rig, 2))
  fireEvent.mouseEnter(row)
  fireEvent.mouseDown(row)
  await rig.settle()
  expect(fetches(rig, ulid(2))).toBe(1)
  gate.release()
  await rig.settle()
  act(() => {
    fireEvent.click(row)
  })
  await rig.settle()
  expect(fetches(rig, ulid(2))).toBe(1)
  expect(rig.view.queryAllByTestId('message').length).toBe(1)
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
})

test('a conversation row on screen fetches its newest page by itself so the open needs no wait', async () => {
  const rig = listRig({
    conversations: [conversation(1), conversation(2)],
    extra: (
      <ControlProvider>
        <ChatScreen />
      </ControlProvider>
    ),
  })
  rig.fake.on('GET', `messages?conversation=${ulid(2)}`, () => ({ body: { messages: [message(2, ulid(2))] } }))
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 500)))
  await rig.settle()
  expect(fetches(rig, ulid(2))).toBe(1)
  act(() => {
    fireEvent.click(must(rowOf(rig, 2)))
  })
  await rig.settle()
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
  expect(rig.view.queryAllByTestId('message').length).toBe(1)
  expect(fetches(rig, ulid(2))).toBe(1)
})

test('a prefetched conversation opens without a skeleton or a second request', async () => {
  const rig = listRig({
    conversations: [conversation(1), conversation(2)],
    extra: (
      <ControlProvider>
        <ChatScreen />
      </ControlProvider>
    ),
  })
  rig.fake.on('GET', `messages?conversation=${ulid(2)}`, () => ({ body: { messages: [message(2, ulid(2))] } }))
  const row = must(rowOf(rig, 2))
  fireEvent.mouseEnter(row)
  await rig.settle()
  act(() => {
    fireEvent.click(row)
  })
  await rig.settle()
  expect(rig.view.queryByTestId('bubble-skeleton')).toBeNull()
  expect(rig.view.queryAllByTestId('message').length).toBe(1)
  expect(fetches(rig, ulid(2))).toBe(1)
})

test('a resync that empties the stream fetches the open conversation again', async () => {
  const rig = rigOf()
  await rig.open(CONV)
  expect(rig.ids().length).toBe(1)
  const count = (): number => rig.fake.calls.filter((call) => call.path === `messages?conversation=${ulid(CONV)}`).length
  expect(count()).toBe(1)
  act(() => {
    applyBoot(rig.state, bootPayload({ conversations: [conversation(1), conversation(2)] }))
  })
  await flush()
  expect(count()).toBe(2)
  expect(rig.ids().length).toBe(1)
})

test('sending a message clears the input at once and shows the bubble with a clock until the core accepts it', async () => {
  const rig = rigOf()
  await rig.open(CONV)
  const input = rig.view.getByTestId('composer-input') as HTMLTextAreaElement
  act(() => {
    fireEvent.change(input, { target: { value: 'hello' } })
  })
  const gate = rig.fake.hold('POST', 'intent')
  act(() => {
    fireEvent.click(rig.view.getByTestId('composer-send'))
  })
  expect(input.value).toBe('')
  const bubble = must(rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id')?.startsWith('pending-')))
  expect(bubble.textContent).toContain('hello')
  expect(bubble.querySelector('[data-testid="tick"][data-state="sending"]')).not.toBeNull()
  expect(bubble.querySelector('[data-testid="spinner"]')).toBeNull()
  gate.release()
  await flush()
  const after = must(rig.view.queryAllByTestId('message').find((node) => node.getAttribute('data-id')?.startsWith('pending-')))
  expect(after.querySelector('[data-testid="tick"][data-state="sending"]')).not.toBeNull()
  expect(after.textContent).toMatch(/\d:\d\d/)
})

test('an upload in flight shows a non blocking sending note that disappears when the files are done', async () => {
  const file = new File(['abc'], 'a.txt', { type: 'text/plain' })
  const choose: PickedFile[] = [{ name: 'a.txt', type: 'text/plain', size: 3, uri: '', file }]
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV))] }, host: { pickFiles: () => Promise.resolve(choose) } })
  await rig.open(CONV)
  const gate = rig.holdUploads()
  act(() => {
    fireEvent.click(rig.view.getByTestId('composer-attach'))
  })
  await flush()
  act(() => {
    fireEvent.click(rig.view.getByTestId('sd-ok'))
  })
  await flush()
  const note = rig.view.getByTestId('uploading')
  expect(note.getAttribute('role')).toBe('status')
  expect(note.querySelector('[data-testid="spinner"]')).not.toBeNull()
  expect(note.textContent).toContain(en['upload.sending'].replace('{count}', '1'))
  gate.release()
  await flush()
  expect(rig.view.queryByTestId('uploading')).toBeNull()
})

test('the sending note stays after the upload until the message itself is accepted', async () => {
  const file = new File(['abc'], 'a.txt', { type: 'text/plain' })
  const choose: PickedFile[] = [{ name: 'a.txt', type: 'text/plain', size: 3, uri: '', file }]
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV))] }, host: { pickFiles: () => Promise.resolve(choose) } })
  await rig.open(CONV)
  const gate = rig.fake.hold('POST', 'intent')
  act(() => {
    fireEvent.click(rig.view.getByTestId('composer-attach'))
  })
  await flush()
  act(() => {
    fireEvent.click(rig.view.getByTestId('sd-ok'))
  })
  await flush()
  expect(rig.uploads.length).toBe(1)
  expect(rig.view.getByTestId('uploading').textContent).toContain(en['upload.sending'].replace('{count}', '1'))
  gate.release()
  await flush()
  expect(rig.view.queryByTestId('uploading')).toBeNull()
})

test('an action button on a message is busy until the core answers', async () => {
  const action = { id: ulid(900), action: { type: 'held.sendNow' as const, conversationId: ulid(CONV) }, label: { code: 'button_held_send_now' as const } }
  const rig = rigOf({ 1: [message(1, ulid(CONV), { actions: [[action]] })] })
  await rig.open(CONV)
  const gate = rig.fake.hold('POST', 'intent')
  const button = must(rig.view.queryAllByTestId('action')[0])
  act(() => {
    fireEvent.click(button)
  })
  await flush()
  expect(rig.view.queryAllByTestId('action')[0]?.getAttribute('aria-disabled')).toBe('true')
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)))
  expect(rig.view.queryAllByTestId('action')[0]?.querySelector('[data-testid="spinner"]')).not.toBeNull()
  gate.release()
  await flush()
  expect(rig.view.queryAllByTestId('action')[0]?.querySelector('[data-testid="spinner"]')).toBeNull()
  expect(rig.view.queryAllByTestId('action')[0]?.getAttribute('aria-disabled')).not.toBe('true')
})

test('the stream sits directly in a plain content view so the reveal never wraps it in an animated layer', async () => {
  const rig = rigOf()
  await rig.open(CONV)
  await flush()
  const content = rig.view.getByTestId('stream-content')
  expect(content.parentElement).toBe(rig.view.getByTestId('stream-frame'))
  expect(getComputedStyle(content).animationName).toBe('')
  let node: HTMLElement | null = rig.view.getByTestId('scroller')
  while (node !== null && node !== content) {
    expect(getComputedStyle(node).animationName).toBe('')
    node = node.parentElement
  }
  expect(node).toBe(content)
})
