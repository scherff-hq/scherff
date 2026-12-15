import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { installDom } from '../dom'
import { folder, folderOf, must, rig, within } from './support'

test('hovering a row only changes visibility so the row keeps its size', () => {
  const r = rig({ folders: [folder('a', 'A')] })
  const size = (): string => {
    const box = must(folderOf(r, 'a')).firstElementChild as HTMLElement
    const style = getComputedStyle(box)
    return [style.width, style.height, style.padding, style.margin, style.minHeight].join('|')
  }
  const acts = (): HTMLElement => must(must(within(folderOf(r, 'a'), 'acts')).parentElement)
  expect(getComputedStyle(acts()).opacity).toBe('0')
  const before = size()
  fireEvent.mouseEnter(must(folderOf(r, 'a')))
  expect(getComputedStyle(acts()).opacity).not.toBe('0')
  expect(acts().style.display).not.toBe('none')
  expect(size()).toBe(before)
})

test('on a touch screen the row actions are gone and the live chip placeholder stays visible', () => {
  installDom()
  const real = window.matchMedia.bind(window)
  window.matchMedia = (() => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia
  const r = rig({ folders: [folder('a', 'A')] })
  window.matchMedia = real
  expect(within(folderOf(r, 'a'), 'acts')).toBeNull()
  expect(getComputedStyle(must(within(folderOf(r, 'a'), 'flive'))).opacity).not.toBe('0')
})
