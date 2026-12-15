import { expect, test } from 'bun:test'
import { act } from 'react'
import { Text } from 'react-native'
import { renderUi } from './render'
import { ScherffApp } from '../src/App'
import { useHost } from '../src/host'
import { useLayout } from '../src/layout'
import { fakeHost } from './host'

function Probe(): React.JSX.Element {
  const { mode, width, fontScale } = useLayout()
  return <Text testID="probe">{`${mode}:${String(width)}:${String(fontScale)}`}</Text>
}

test('the app shows the loading skeleton while the connection is being made', () => {
  const { getByTestId } = renderUi(<ScherffApp deps={{ fetch: (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch }} host={fakeHost()} />)
  expect(getByTestId('list-skeleton').getAttribute('aria-busy')).toBe('true')
})

test('the layout is narrow up to 720 px and wide from 721 px, the old panel breakpoint', () => {
  const narrow = renderUi(<Probe />, { width: 720 })
  expect(narrow.getByTestId('probe').textContent).toBe('narrow:720:1')
  narrow.unmount()
  const wide = renderUi(<Probe />, { width: 721 })
  expect(wide.getByTestId('probe').textContent).toBe('wide:721:1')
})

test('the layout follows a resize and the system font scale', () => {
  const view = renderUi(<Probe />, { width: 1023, fontScale: 2 })
  expect(view.getByTestId('probe').textContent).toBe('wide:1023:2')
  act(() => {
    view.resize(320, 1)
  })
  expect(view.getByTestId('probe').textContent).toBe('narrow:320:1')
})

test('renderUi gives components the fake host with the given overrides', () => {
  function Platform(): React.JSX.Element {
    return <Text testID="platform">{useHost().platform}</Text>
  }
  const view = renderUi(<Platform />, { host: { platform: 'ios' } })
  expect(view.getByTestId('platform').textContent).toBe('ios')
})

test('the fake host keeps values in memory', async () => {
  const host = fakeHost()
  await host.storage.set('a', '1')
  expect(await host.storage.get('a')).toBe('1')
  expect(await host.storage.keys()).toEqual(['a'])
  await host.storage.remove('a')
  expect(await host.storage.get('a')).toBeNull()
})
