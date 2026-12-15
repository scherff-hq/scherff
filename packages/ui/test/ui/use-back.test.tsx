import { expect, spyOn, test } from 'bun:test'
import { act, useState } from 'react'
import { BackHandler } from 'react-native'
import { renderUi } from '../render'

function backs() {
  const handlers: (() => boolean)[] = []
  let removed = 0
  const spy = spyOn(BackHandler, 'addEventListener').mockImplementation(((_event: string, handler: () => boolean) => {
    handlers.push(handler)
    return {
      remove: () => {
        removed += 1
      },
    }
  }) as never)
  return {
    handlers,
    removed: () => removed,
    restore: () => {
      spy.mockRestore()
    },
  }
}

test('the hardware back button runs the newest callback, is swallowed, and registers only once while active', async () => {
  const { useBack } = await import('../../src/ui/useBack.native')
  const seen: string[] = []
  let change: (next: { active: boolean; tag: string }) => void = () => undefined
  function Probe() {
    const [{ active, tag }, set] = useState({ active: true, tag: 'a' })
    change = set
    useBack(active, () => {
      seen.push(tag)
    })
    return null
  }
  const spy = backs()
  try {
    renderUi(<Probe />)
    act(() => {
      change({ active: true, tag: 'b' })
    })
    expect(spy.handlers).toHaveLength(1)
    expect(spy.handlers[0]?.()).toBe(true)
    expect(seen).toEqual(['b'])
    act(() => {
      change({ active: false, tag: 'b' })
    })
    expect(spy.removed()).toBe(1)
  } finally {
    spy.restore()
  }
})

test('an inactive hook does not take the back button', async () => {
  const { useBack } = await import('../../src/ui/useBack.native')
  function Probe() {
    useBack(false, () => undefined)
    return null
  }
  const spy = backs()
  try {
    renderUi(<Probe />)
    expect(spy.handlers).toHaveLength(0)
  } finally {
    spy.restore()
  }
})
