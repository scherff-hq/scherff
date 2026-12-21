import { expect, test } from 'bun:test'
import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import { applyEvent } from '@scherff/client'
import { chatRig, CONV, conversation, flush, message, ulid } from './support'

const author = { kind: 'plugin', plugin: 'alpha' } as const
const buttons = [
  { id: 'btn-1', label: { text: 'Answer' }, action: { type: 'plugin.action', plugin: 'alpha', kind: 'answer' } },
  { id: 'btn-2', label: { text: 'Close' }, action: { type: 'plugin.action', plugin: 'alpha', kind: 'close' } },
] as const

async function inPlugin(kind: 'plugin' | 'control') {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV), { author, actions: [[...buttons]] })] } })
  act(() => {
    applyEvent(rig.state, {
      type: 'conversation.updated',
      seq: 1,
      at: 1,
      conversation: conversation(CONV, { kind, ...(kind === 'plugin' ? { plugin: 'alpha' } : {}) }),
    })
  })
  await rig.open(CONV)
  return rig
}

const actionOf = (rig: Awaited<ReturnType<typeof inPlugin>>, id: string): HTMLElement => {
  const found = rig.view.queryAllByTestId('action').find((node) => node.getAttribute('data-id') === id)
  if (found === undefined) throw new Error('no action')
  return found
}

test('a plugin message shows its author and its buttons in the old keyboard markup', async () => {
  const rig = await inPlugin('plugin')
  expect(rig.view.getByTestId('who').textContent).toBe('alpha')
  expect(rig.view.getAllByTestId('action').map((node) => node.textContent)).toEqual(['Answer', 'Close'])
})

test('tapping a plugin button invokes that action in a plugin conversation and in the control conversation', async () => {
  for (const kind of ['plugin', 'control'] as const) {
    const rig = await inPlugin(kind)
    act(() => {
      fireEvent.click(actionOf(rig, 'btn-2'))
    })
    await flush()
    expect(rig.intents().at(-1)?.body).toEqual({ type: 'invokeAction', actionId: 'btn-2' })
    rig.view.unmount()
  }
})

test('a refused plugin button is shown from the notice catalog', async () => {
  const rig = await inPlugin('plugin')
  rig.result.value = { ok: false, code: 'not_supported' }
  act(() => {
    fireEvent.click(actionOf(rig, 'btn-1'))
  })
  await flush()
  expect(rig.toasts).toHaveLength(1)
})

test('a reopened conversation event updates the open conversation', async () => {
  const rig = await inPlugin('plugin')
  act(() => {
    applyEvent(rig.state, {
      type: 'conversation.closed',
      seq: 2,
      at: 1,
      conversation: conversation(CONV, { kind: 'plugin', plugin: 'alpha', status: 'closed' }),
    })
  })
  expect(rig.state.conversations.get(ulid(CONV))?.status).toBe('closed')
  act(() => {
    applyEvent(rig.state, { type: 'conversation.reopened', seq: 3, at: 1, conversation: conversation(CONV, { kind: 'plugin', plugin: 'alpha' }) })
  })
  expect(rig.state.conversations.get(ulid(CONV))?.status).toBe('open')
})

test('files can be uploaded into a plugin conversation', async () => {
  const file = new File(['abc'], 'a.txt', { type: 'text/plain' })
  const rig = chatRig({
    history: { 1: [message(1, ulid(CONV), { author, actions: [[...buttons]] })] },
    host: { pickFiles: () => Promise.resolve([{ name: 'a.txt', type: 'text/plain', size: 3, uri: '', file }]) },
  })
  act(() => {
    applyEvent(rig.state, { type: 'conversation.updated', seq: 1, at: 1, conversation: conversation(CONV, { kind: 'plugin', plugin: 'alpha' }) })
  })
  await rig.open(CONV)
  act(() => {
    fireEvent.click(rig.view.getByTestId('composer-attach'))
  })
  await flush()
  act(() => {
    fireEvent.click(rig.view.getByTestId('sd-ok'))
  })
  await flush()
  expect(rig.uploads).toHaveLength(1)
  expect(rig.intents().at(-1)?.body).toEqual({ type: 'sendFiles', conversationId: ulid(CONV), fileIds: [ulid(701)] })
})
