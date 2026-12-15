import { expect, test } from 'bun:test'
import { act } from 'react'
import { bootApp, bootPayload, conversation, flush } from '../support'

test('before the snapshot arrives the shell shows a list skeleton and no spinner text, then the real list replaces it in place', async () => {
  let gate: { release(): void } | undefined
  const { view } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ body: bootPayload({ conversations: [conversation(1)] }) }))
    gate = fake.hold('GET', 'boot')
  })
  expect(view.getAllByTestId('skeleton-row').length).toBeGreaterThan(3)
  expect(view.getByTestId('side').contains(view.getByTestId('list-skeleton'))).toBe(true)
  expect(view.getByTestId('view')).not.toBeNull()
  expect(view.getByTestId('list-skeleton').getAttribute('aria-busy')).toBe('true')
  expect(view.container.textContent).toBe(view.getByTestId('title').textContent)
  act(() => {
    gate?.release()
  })
  await flush()
  expect(view.queryByTestId('list-skeleton')).toBeNull()
  expect(view.getByTestId('side').contains(view.getByTestId('list-screen'))).toBe(true)
})

test('a failed boot replaces the skeleton with the load failure', async () => {
  const { view } = bootApp((fake) => {
    fake.on('GET', 'boot', () => ({ status: 500, body: { code: 'bad_request' } }))
  })
  await flush()
  expect(view.queryByTestId('list-skeleton')).toBeNull()
  expect(view.getByRole('alert')).not.toBeNull()
})
