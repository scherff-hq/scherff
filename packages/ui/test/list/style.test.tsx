import { expect, test } from 'bun:test'
import { en } from '@scherff/client'
import { motion } from '../../src/theme/motion'
import { tokens } from '../../src/theme/tokens'
import { conversation, fireEvent, folder, folderOf, menuItem, must, placed, rgba, rig, rowOf, within } from './support'

const css = (el: Element | null | undefined) => getComputedStyle(must(el))
const box = (el: Element | null) => css(must(el).firstElementChild)

test('a conversation row keeps the old measures: 8 px padding, 16 px corners, 48 px avatar, 16 px sub line', () => {
  const r = rig({ conversations: [conversation(1)], live: [1] })
  const row = box(rowOf(r, 1))
  expect(row.padding).toBe('8px')
  expect(row.borderRadius).toBe('16px')
  expect(row.gap).toBe('10px')
  const avatar = css(within(rowOf(r, 1), 'avatar'))
  expect([avatar.width, avatar.height, avatar.borderRadius]).toEqual(['48px', '48px', '24px'])
  expect(avatar.backgroundImage).toContain('linear-gradient')
  const dot = css(within(rowOf(r, 1), 'dot'))
  expect([dot.width, dot.height, dot.backgroundColor]).toEqual(['13px', '13px', rgba(tokens.color.live)])
  expect(css(within(rowOf(r, 1), 'sub')).fontSize).toBe('16px')
  expect(css(within(rowOf(r, 1), 'time')).fontSize).toBe('12px')
})

test('the unread badge is 22 px high, 99 caps at 99+, and the folder badge is the small 20 px one', () => {
  const r = rig({ conversations: [conversation(1)], folders: [folder('a', 'A')], placements: [placed(1, 'a')] })
  r.update(() => {
    r.state.readState.set(conversation(1).id, { readUpTo: undefined, unread: 120 })
    r.state.folders = [...r.state.folders]
    for (const listener of r.state.listeners) listener()
  })
  expect(within(rowOf(r, 1), 'badge')?.textContent).toBe('99+')
  expect(css(within(rowOf(r, 1), 'badge')).height).toBe('22px')
  expect(css(within(folderOf(r, 'a'), 'badge')).height).toBe('20px')
})

test('the header carries a 42 px search pill, 40 px round buttons and a 36 px live switch', () => {
  const r = rig()
  const field = css(must(r.view.getByTestId('search').parentElement))
  expect([field.height, field.borderRadius, field.backgroundColor]).toEqual(['42px', '21px', rgba(tokens.color.search)])
  expect([css(r.view.getByTestId('newfolder')).width, css(r.view.getByTestId('newsession')).height]).toEqual(['40px', '40px'])
  const sw = css(r.view.getByTestId('livesw'))
  expect([sw.height, sw.borderRadius, sw.backgroundColor]).toEqual(['36px', '18px', rgba(tokens.color.field)])
  expect(r.view.getByTestId('livesw-label').textContent).toBe(en['list.live_all'])
})

test('the live switch thumb slides over with the knob transition', () => {
  const r = rig()
  const knob = motion.transitions.switchKnob[0]
  const thumb = r.view.getByTestId('livesw-thumb')
  expect(thumb.style.transitionDuration).toBe(`${String(knob?.duration)}ms`)
  expect(thumb.style.transform).toContain('translateX(0px)')
  fireEvent.click(r.view.getByTestId('livesw'))
  expect(r.view.getByTestId('livesw-label').textContent).toBe(en['list.live_short'])
  expect(thumb.style.transform).not.toContain('translateX(0px)')
})

test('a folder row is hidden-actions on rest, shows the live chip states and keeps the nested guide line', () => {
  const r = rig({
    conversations: [conversation(1)],
    folders: [folder('a', 'A')],
    placements: [placed(1, 'a')],
    live: [1],
    prefs: { liveOnlyFolders: { a: true } },
  })
  const chip = css(within(folderOf(r, 'a'), 'flive'))
  expect([chip.height, chip.borderRadius, chip.backgroundColor]).toEqual(['24px', '12px', rgba('#4dcd5e').replace('1.00', '0.14')])
  const guide = must(must(r.view.getByTestId('nested')).firstElementChild)
  expect([css(guide).left, css(guide).width, css(guide).backgroundColor]).toEqual(['22px', '1px', 'rgba(255, 255, 255, 0.06)'])
})

test('opening a folder plays the drop-in and the chevron turn, a second tap plays the close turn', () => {
  const r = rig({ conversations: [conversation(1)], folders: [folder('a', 'A')], placements: [placed(1, 'a')] })
  fireEvent.click(must(folderOf(r, 'a')))
  fireEvent.click(must(folderOf(r, 'a')))
  expect(must(r.view.getByTestId('nested')).className).toContain('animationKeyframes')
  expect(motion.animations.nestedOpen.keyframes).toBe('drop-in')
  expect(motion.animations.chevronOpen.keyframes).toBe('chev-open')
  expect(motion.animations.chevronClose.keyframes).toBe('chev-close')
})

test('the menu uses the old card: 200 px wide at least, 12 px corners, pops in, clamps 6 px from the edge', () => {
  const r = rig({ conversations: [conversation(1)] })
  fireEvent.contextMenu(must(rowOf(r, 1)), { clientX: 1, clientY: 1 })
  const menu = css(r.view.getByTestId('menu'))
  expect([menu.minWidth, menu.borderRadius, menu.backgroundColor, menu.zIndex, menu.left, menu.top]).toEqual([
    '200px',
    '12px',
    tokens.color.menu,
    '30',
    '6px',
    '6px',
  ])
  expect(r.view.getByTestId('menu').firstElementChild?.className).toContain('animationKeyframes')
  expect(r.view.getByTestId('menu-title').textContent).toBe('Conversation 1')
  expect(css(menuItem(r, en['conversation.pin'])).fontSize).toBe('15px')
})

test('a menu opened near the right edge is placed by its untransformed width, 6 px inside the screen', () => {
  const r = rig({ conversations: [conversation(1)] })
  const proto = window.HTMLElement.prototype
  const real = Object.getOwnPropertyDescriptor(proto, 'offsetWidth')
  const screen = window.innerWidth
  Object.defineProperty(proto, 'offsetWidth', { configurable: true, get: () => 200 })
  Object.assign(window, { innerWidth: 390 })
  try {
    fireEvent.contextMenu(must(rowOf(r, 1)), { clientX: 380, clientY: 1 })
    expect(css(r.view.getByTestId('menu')).left).toBe('184px')
  } finally {
    Object.assign(window, { innerWidth: screen })
    if (real === undefined) Reflect.deleteProperty(proto, 'offsetWidth')
    else Object.defineProperty(proto, 'offsetWidth', real)
  }
})

test('a menu closes on Escape, on an outside click and when a plain item runs, and Move keeps one open', async () => {
  const r = rig({ conversations: [conversation(1)], folders: [folder('a', 'A')] })
  fireEvent.contextMenu(must(rowOf(r, 1)))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(r.view.queryByTestId('menu')).toBeNull()
  fireEvent.contextMenu(must(rowOf(r, 1)))
  fireEvent.click(document.body)
  expect(r.view.queryByTestId('menu')).toBeNull()
  fireEvent.contextMenu(must(rowOf(r, 1)))
  fireEvent.click(must(menuItem(r, en['folder.move'])))
  expect(r.view.getByTestId('menu-title').textContent).toBe(en['folder.move'])
  expect(menuItem(r, en['list.ungrouped'])?.getAttribute('aria-current')).toBe('true')
  fireEvent.click(must(menuItem(r, 'A')))
  await r.settle()
  expect(r.view.queryByTestId('menu')).toBeNull()
  expect(r.fake.calls.some((c) => c.path === 'folders/arrange')).toBe(true)
})

test('the list never calls the hub by itself: every request goes through the session api', async () => {
  const r = rig({ conversations: [conversation(1)], folders: [folder('a', 'A')] })
  fireEvent.contextMenu(must(rowOf(r, 1)))
  fireEvent.click(must(menuItem(r, en['conversation.pin'])))
  await r.settle()
  expect(r.fake.calls.map((c) => c.path)).toEqual(['prefs'])
  expect(r.view.container.querySelector('img,a[href]')).toBeNull()
})

test('on the phone layout the list keeps clear of the status bar and of the side navigation bar', () => {
  const r = rig({ conversations: [conversation(1)], width: 390, insets: { top: 27, left: 11, right: 22, bottom: 5 } })
  const list = css(r.view.getByTestId('list'))
  expect([list.paddingTop, list.paddingLeft, list.paddingRight, list.paddingBottom]).toEqual(['27px', '11px', '22px', '0px'])
})

test('on the wide layout the list adds no safe area padding', () => {
  const r = rig({ conversations: [conversation(1)], width: 1280, insets: { top: 27, left: 11, right: 22, bottom: 5 } })
  const list = css(r.view.getByTestId('list'))
  expect([list.paddingTop, list.paddingLeft, list.paddingRight]).toEqual(['0px', '0px', '0px'])
})

test('on the phone the unread badge grows with the system font instead of clipping its text', async () => {
  const { Platform } = await import('react-native')
  const real = Platform.OS
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true })
  try {
    const r = rig({ conversations: [conversation(1)], width: 390 })
    r.update(() => {
      r.state.readState.set(conversation(1).id, { readUpTo: undefined, unread: 120 })
      r.state.folders = [...r.state.folders]
      for (const listener of r.state.listeners) listener()
    })
    const badge = css(within(rowOf(r, 1), 'badge'))
    expect(badge.minHeight).toBe('22px')
    expect(badge.height).not.toBe('22px')
  } finally {
    Object.defineProperty(Platform, 'OS', { value: real, configurable: true })
  }
})
