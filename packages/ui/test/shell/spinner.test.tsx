import { expect, test } from 'bun:test'
import { Spinner } from '../../src/shell/Loader'
import { renderUi } from '../render'

test('the ring sits inside the turning view so the phone turns the ring and not an empty box', () => {
  const view = renderUi(<Spinner size={18} color="rgb(1, 2, 3)" />)
  const ring = view.getByTestId('spinner-ring')
  const turning = ring.parentElement
  if (turning === null) throw new Error('missing turning view')
  expect(getComputedStyle(ring).borderTopWidth).toBe('2px')
  expect(getComputedStyle(turning).borderTopWidth).not.toBe('2px')
  expect(turning.parentElement).toBe(view.getByTestId('spinner'))
})

test('the spinner keeps its ring centred when its wrapper is taller', () => {
  const view = renderUi(<Spinner />)
  const style = getComputedStyle(view.getByTestId('spinner'))
  expect(style.justifyContent).toBe('center')
  expect(style.alignItems).toBe('center')
})
