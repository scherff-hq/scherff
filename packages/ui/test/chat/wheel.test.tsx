import { expect, mock, test } from 'bun:test'
import { useRef } from 'react'
import { FlatList, Text } from 'react-native'
import { fireEvent } from '@testing-library/react'
import { Pre } from '../../src/chat/Scrolling'
import { useInvertedWheel } from '../../src/chat/wheel'
import { renderUi } from '../render'
import { flush } from './support'

function List() {
  const ref = useRef<FlatList<unknown>>(null)
  useInvertedWheel(ref, () => undefined)
  return <FlatList data={[1]} inverted ref={ref} renderItem={() => <Text testID="inside">row</Text>} />
}

function wheelOn(target: Element, deltaX: number, deltaY: number): boolean {
  return fireEvent.wheel(target, { deltaX, deltaY })
}

async function listWith(reach: () => void) {
  const view = renderUi(<List />)
  await flush()
  const inside = view.getByTestId('inside')
  let node: HTMLElement | null = inside
  while (node !== null && getComputedStyle(node).overflowY !== 'auto' && getComputedStyle(node).overflowY !== 'scroll') node = node.parentElement
  node?.addEventListener('wheel', reach)
  return inside
}

test('a sideways wheel over the inverted list never reaches the handler that would swallow it', async () => {
  const reach = mock(() => undefined)
  const inside = await listWith(reach)
  expect(wheelOn(inside, 60, 3)).toBe(true)
  expect(wheelOn(inside, 60, 0)).toBe(true)
  expect(reach).not.toHaveBeenCalled()
})

test('a vertical wheel over the inverted list is still taken over by the list', async () => {
  const reach = mock(() => undefined)
  const inside = await listWith(reach)
  expect(wheelOn(inside, 0, 40)).toBe(false)
  expect(reach).not.toHaveBeenCalled()
})

test('sideways blocks show their scroll bar on the web', () => {
  const view = renderUi(<Pre>wide</Pre>)
  expect(getComputedStyle(view.getByText('wide').parentElement?.parentElement as Element).scrollbarWidth).not.toBe('none')
})
