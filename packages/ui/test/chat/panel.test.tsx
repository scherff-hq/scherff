import { expect, test } from 'bun:test'
import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import { en, select } from '@scherff/client'
import { installDom } from '../dom'
import { bootApp, bootPayload, conversation, flush, message, ulid } from '../support'

test('the panel mounts the chat view next to the list and opening a row shows its messages', async () => {
  const { view, session } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq: 1 }) }))
    fake.on('GET', `messages?conversation=${ulid(1)}`, () => ({ body: { messages: [message(1, ulid(1))] } }))
  })
  await flush()
  expect(view.getByTestId('view').textContent).toContain(en['chat.empty'])
  act(() => {
    fireEvent.click(view.getByTestId(`row-${ulid(1)}`))
  })
  await flush()
  expect(view.queryAllByTestId('message').length).toBe(1)
  expect(session().state.current).toBe(ulid(1))
  act(() => {
    select(session().state, undefined)
  })
  await flush()
  expect(view.getByTestId('view').textContent).toContain(en['chat.empty'])
})

test('a stored draft shows as the draft line in the list row after a reload', async () => {
  installDom()
  window.localStorage.setItem(`scherff.draft.${ulid(1)}`, 'unsent words')
  const { view } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)], seq: 1 }) }))
  })
  await flush()
  expect(view.getByTestId(`row-${ulid(1)}`).textContent).toContain(`${en['list.draft']} unsent words`)
  window.localStorage.clear()
})
