import { expect, test } from 'bun:test'
import { act } from 'react'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { TOAST_MS, useToast } from '../../src/shell/Toast'

function Caller({ text, kind }: { text: string; kind?: 'info' | 'error' }): React.JSX.Element {
  const toast = useToast()
  return (
    <button
      data-testid="go"
      onClick={() => {
        toast(text, kind)
      }}
    />
  )
}

test('the toast sits in a full width holder and is not pushed by a half width offset that clips it on a phone', () => {
  const view = renderUi(sessionWrap(<Caller text="centred" />).element)
  act(() => {
    view.getByTestId('go').click()
  })
  expect(getComputedStyle(view.getByTestId('toast')).left).not.toBe('50%')
})

test('the toaster shows text, replaces it and hides after the delay', () => {
  const wrapped = sessionWrap(<Caller text="first" />)
  const view = renderUi(wrapped.element)
  act(() => {
    view.getByTestId('go').click()
  })
  expect(view.getByTestId('toast').textContent).toBe('first')
  expect(view.getByTestId('toast').getAttribute('role')).toBe('status')
  expect(wrapped.timers.delays).toEqual([TOAST_MS])
  view.rerender(sessionWrap(<Caller text="second" kind="error" />, { schedule: wrapped.timers.schedule }).element)
  act(() => {
    view.getByTestId('go').click()
  })
  expect(view.getAllByTestId('toast').length).toBe(1)
  expect(view.getByTestId('toast').textContent).toBe('second')
  expect(view.getByTestId('toast').getAttribute('role')).toBe('alert')
  act(() => {
    wrapped.timers.fire()
  })
  act(() => {
    wrapped.timers.fire()
  })
  expect(view.queryByTestId('toast')).toBeNull()
})
