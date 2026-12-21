import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { en } from '@scherff/client'
import { chatRig } from '../chat/support'
import type { SharedContent, Shares } from '../../src/host'
import { act, click, CONV, flush, input, intentsOf, type, ulid } from './support'

const photo = { name: 'p.jpg', type: 'image/jpeg', size: 3, uri: 'content://media/1', file: new Blob(['abc']) }

function sharing(...queue: SharedContent[]) {
  const listeners = new Set<() => void>()
  const shares: Shares = {
    take: () => Promise.resolve(queue.shift()),
    watch: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  const rig = chatRig({ host: { shares } })
  return {
    rig,
    share: async (content: SharedContent): Promise<void> => {
      queue.push(content)
      act(() => {
        for (const listener of listeners) listener()
      })
      await flush()
    },
  }
}

type Rig = ReturnType<typeof sharing>['rig']

const targets = (rig: Rig): HTMLElement[] => rig.view.queryAllByTestId('share-target')

function choose(rig: Rig, n: number): void {
  const title = rig.state.conversations.get(ulid(n))?.title
  click(targets(rig).find((node) => node.getAttribute('aria-label') === title) ?? null)
}

test('shared files wait for a chat, open its preview with the shared text as caption and are sent there', async () => {
  const { rig } = sharing({ text: 'look', files: [photo] })
  await flush()
  expect(targets(rig)).toHaveLength(2)
  expect(rig.uploads).toEqual([])
  choose(rig, 2)
  await flush()
  expect(rig.view.queryByTestId('share-picker')).toBeNull()
  expect(rig.state.current).toBe(ulid(2))
  expect((rig.view.getByTestId('sd-caption') as HTMLTextAreaElement).value).toBe('look')
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  expect(intentsOf(rig)).toEqual([{ type: 'sendFiles', conversationId: ulid(2), fileIds: [ulid(701)], caption: 'look' }])
})

test('text shared into the open chat joins what was typed there and is not sent by itself', async () => {
  const { rig, share } = sharing()
  await rig.open(CONV)
  type(rig, 'read this')
  await share({ text: 'https://example.com', files: [] })
  choose(rig, CONV)
  await flush()
  expect(input(rig).value).toBe('read this https://example.com')
  expect(intentsOf(rig)).toEqual([])
})

test('closing the picker drops the share and leaves the open chat alone', async () => {
  const { rig } = sharing({ text: 'look', files: [photo] })
  await rig.open(CONV)
  click(rig.view.getByTestId('share-close'))
  await flush()
  await rig.open(2)
  expect(rig.view.queryByTestId('share-picker')).toBeNull()
  expect(rig.view.queryByTestId('senddlg')).toBeNull()
  expect(input(rig).value).toBe('')
})

test('the search narrows the chats and says when none is left', async () => {
  const { rig } = sharing({ text: 'look', files: [] })
  await flush()
  act(() => {
    fireEvent.change(rig.view.getByTestId('share-search'), { target: { value: 'no such chat' } })
  })
  expect(targets(rig)).toHaveLength(0)
  expect(rig.view.getByTestId('share-picker').textContent).toContain(en['list.no_results'])
})

test('a share that cannot be read is reported', async () => {
  const rig = chatRig({ host: { shares: { take: () => Promise.reject(new Error('gone')), watch: () => () => undefined } } })
  await flush()
  expect(rig.toasts).toEqual([en['attach.failed']])
})
