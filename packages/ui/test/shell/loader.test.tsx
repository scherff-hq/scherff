import { expect, test } from 'bun:test'
import { act } from 'react'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { motion } from '../../src/theme/motion'
import { webAnimation } from '../../src/ui/animation'
import { LOADER_DELAY_MS, BusyButton, Spinner, useBusy } from '../../src/shell/Loader'
import { BubbleSkeleton, ChoiceSkeleton, DashboardSkeleton, ListSkeleton } from '../../src/shell/Skeleton'

function Job({ work }: { work: () => Promise<unknown> }): React.JSX.Element {
  const { busy, run } = useBusy()
  return (
    <BusyButton
      busy={busy}
      testID="go"
      onPress={() => {
        void run(work).catch(() => undefined)
      }}
    >
      <span>Go</span>
    </BusyButton>
  )
}

test('the loader delay lives in one constant and is published as a css variable on the document', () => {
  expect(LOADER_DELAY_MS).toBeGreaterThan(0)
  expect(LOADER_DELAY_MS).toBe(motion.loaderDelay)
  expect(webAnimation('loaderReveal', false).animationDelay).toBe(`${String(LOADER_DELAY_MS)}ms`)
  expect(webAnimation('loaderReveal', true).animationDelay).toBe(`${String(LOADER_DELAY_MS)}ms`)
})

test('the spinner is the login modal spinner, hidden from assistive tech and revealed after the delay', () => {
  const view = renderUi(<Spinner />)
  const el = view.getByTestId('spinner')
  expect(el.getAttribute('aria-hidden')).toBe('true')
  expect(webAnimation('loaderReveal', false).opacity).toBe(0)
  expect(webAnimation('spinner', false).animationIterationCount).toBe('infinite')
  expect(webAnimation('spinner', false).animationDuration).toBe('800ms')
})

test('setBusy disables the button at once, keeps one spinner and removes it again', async () => {
  let release: () => void = () => undefined
  const view = renderUi(
    sessionWrap(
      <Job
        work={() =>
          new Promise<void>((resolve) => {
            release = resolve
          })
        }
      />,
    ).element,
  )
  const button = view.getByTestId('go')
  act(() => {
    button.click()
  })
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(view.getAllByTestId('spinner').length).toBe(1)
  act(() => {
    button.click()
  })
  expect(view.getAllByTestId('spinner').length).toBe(1)
  await act(async () => {
    release()
    await Promise.resolve()
  })
  expect(button.getAttribute('aria-disabled')).not.toBe('true')
  expect(view.queryByTestId('spinner')).toBeNull()
})

test('whilePending keeps the button busy until the work settles, also when it fails', async () => {
  let fail: (error: Error) => void = () => undefined
  const view = renderUi(
    sessionWrap(
      <Job
        work={() =>
          new Promise<void>((_resolve, reject) => {
            fail = reject
          })
        }
      />,
    ).element,
  )
  const button = view.getByTestId('go')
  act(() => {
    button.click()
  })
  expect(view.getAllByTestId('spinner').length).toBe(1)
  await act(async () => {
    fail(new Error('x'))
    await Promise.resolve()
  })
  expect(button.getAttribute('aria-disabled')).not.toBe('true')
  expect(view.queryByTestId('spinner')).toBeNull()
})

test('skeletons are shaped like the real content and are marked busy and decorative', () => {
  const list = renderUi(<ListSkeleton />)
  const root = list.getByTestId('list-skeleton')
  expect(root.getAttribute('aria-busy')).toBe('true')
  const rows = list.getAllByTestId('skeleton-row')
  expect(rows.length).toBeGreaterThan(3)
  for (const row of rows) {
    expect(row.querySelectorAll('[data-testid=skeleton-avatar]').length).toBe(1)
    expect(row.querySelectorAll('[data-testid=skeleton-line]').length).toBe(2)
  }
  list.unmount()
  const bubbles = renderUi(<BubbleSkeleton />)
  expect(bubbles.getAllByTestId('skeleton-in').length).toBeGreaterThan(0)
  expect(bubbles.getAllByTestId('skeleton-out').length).toBeGreaterThan(0)
  expect(bubbles.getAllByTestId('skeleton-out')[0]?.querySelectorAll('[data-testid=skeleton-bubble]').length).toBe(1)
  bubbles.unmount()
  const dash = renderUi(<DashboardSkeleton />)
  expect(dash.getAllByTestId('skeleton-section').length).toBeGreaterThan(1)
  expect(dash.getAllByTestId('skeleton-bar').length).toBeGreaterThan(1)
  dash.unmount()
  const choices = renderUi(<ChoiceSkeleton />)
  expect(choices.getAllByTestId('skeleton-choice').length).toBeGreaterThan(1)
})
