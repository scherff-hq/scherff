import { expect, test } from 'bun:test'
import { act } from 'react'
import { fireEvent } from '@testing-library/react'
import { opened } from '../flows/support'
import { FLOAT_MAX, placeFloat } from '../../src/ui/floating-place'

const HOST = { x: 0, y: 0, width: 400, height: 800 }
const ROW = { x: 20, y: 200, width: 360, height: 44 }
const NONE = { top: 0, bottom: 0 }

test('a list opens under its row and is capped when long', () => {
  expect(placeFloat(ROW, HOST, 1000, NONE)).toEqual({ left: 20, top: 248, maxHeight: FLOAT_MAX })
})

test('a list without room below opens above its row', () => {
  expect(placeFloat({ ...ROW, y: 700 }, HOST, 200, NONE)).toEqual({ left: 20, bottom: 104, maxHeight: FLOAT_MAX })
})

test('a short list that fits stays below and a tight one is cut to the larger side', () => {
  expect(placeFloat({ ...ROW, y: 640 }, HOST, 100, NONE)).toEqual({ left: 20, top: 688, maxHeight: 104 })
  expect(placeFloat({ ...ROW, y: 60 }, { ...HOST, height: 300 }, 250, { top: 0, bottom: 20 })).toEqual({ left: 20, top: 108, maxHeight: 164 })
})

test('the position is relative to the host, not to the screen', () => {
  expect(placeFloat({ ...ROW, x: 120, y: 230 }, { ...HOST, x: 100, y: 30 }, 100, NONE)).toMatchObject({ left: 20, top: 248 })
})

const press = (key: string): void => {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key })
  })
}

test('the list is laid over the dialog instead of growing it', async () => {
  const rig = await opened()
  rig.press('ns-fav-toggle')
  expect(rig.one('newses-box').contains(rig.one('ns-fav'))).toBe(false)
})

test('escape and a press outside close only the list and give the focus back to the row', async () => {
  const rig = await opened()
  rig.press('ns-fav-toggle')
  expect(rig.one('ns-fav').contains(document.activeElement)).toBe(true)
  press('Escape')
  expect(rig.all('ns-fav')).toHaveLength(0)
  expect(document.activeElement).toBe(rig.one('ns-fav-toggle'))
  rig.press('ns-fav-toggle')
  rig.press('float-backdrop')
  expect(rig.all('ns-fav')).toHaveLength(0)
  expect(rig.all('newses')).toHaveLength(1)
  press('Escape')
  expect(rig.all('newses')).toHaveLength(0)
})

test('opening a second list closes the first', async () => {
  const rig = await opened()
  rig.press('ns-fav-toggle')
  rig.press('ns-machine-toggle')
  expect(rig.all('ns-fav')).toHaveLength(0)
  expect(rig.one('ns-fav-toggle').getAttribute('aria-expanded')).toBe('false')
  expect(rig.all('ns-machine')).toHaveLength(1)
})
