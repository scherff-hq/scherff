import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { View } from 'react-native'
import { cleanup, fireEvent } from '@testing-library/react'
import { setUiLocale } from '@scherff/client'
import { useLayout } from '../src/layout'
import { ConfirmScreen, OutdatedScreen, PairScreen, RevokedScreen } from '../src/auth/PairScreens'
import { installDom } from './dom'
import { chatRig, conversationMessages, flush as chatFlush } from './chat/support'
import { JOBS, LONG_JOB } from './control/jobs-fixture'
import { controlRig, dashboard } from './control/support'
import { opened as flowOpened } from './flows/support'
import { renderUi } from './render'
import { termRig } from './terminal/support'
import { picture } from './viewer/support'
import { folder } from './list/support'
import { matrixViewports } from '../scripts/matrix-sizes'
import type { Viewport } from '../scripts/matrix-sizes'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const PHONE_LANDSCAPE_HEIGHT = 500

interface Cell extends Viewport {
  physicalWidth: number
  touch: boolean
}

const cells: Cell[] = matrixViewports().map((view) => ({
  ...view,
  physicalWidth: view.width * view.font,
  touch: Math.min(view.width, view.height) * view.font <= 768,
}))

const label = (cell: Cell): string =>
  `${String(cell.physicalWidth)}x${String(cell.height * cell.font)} ${cell.orientation} touch ${String(cell.touch)} font ${String(cell.font)}`

function setScreen(cell: Cell): () => void {
  installDom()
  const real = { matchMedia: window.matchMedia.bind(window), width: window.innerWidth, height: window.innerHeight }
  Object.assign(window, { innerWidth: cell.width, innerHeight: cell.height })
  window.matchMedia = ((query: string) => ({
    matches: cell.touch && (query.includes('coarse') || query.includes('hover: none')),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia
  return () => {
    window.matchMedia = real.matchMedia
    Object.assign(window, { innerWidth: real.width, innerHeight: real.height })
  }
}

function px(value: string): number | undefined {
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(value)
  return match === null ? undefined : Number(match[1])
}

function scrolls(el: Element): boolean {
  for (let node: Element | null = el; node !== null; node = node.parentElement) {
    const x = getComputedStyle(node).overflowX
    if (x === 'auto' || x === 'scroll') return true
  }
  return false
}

const nameOf = (el: Element): string => el.getAttribute('data-testid') ?? el.tagName.toLowerCase()

function wideProps(el: Element, style: CSSStyleDeclaration, width: number): string[] {
  const bad: string[] = []
  for (const prop of ['width', 'minWidth', 'flexBasis'] as const) {
    const value = px(style[prop])
    if (value !== undefined && value > width + 0.5) bad.push(`${nameOf(el)} ${prop} ${String(value)} px on a ${String(width)} px screen`)
  }
  return bad
}

function fixedRow(el: Element, style: CSSStyleDeclaration, width: number): string[] {
  if (style.display !== 'flex' || style.flexDirection !== 'row' || style.flexWrap === 'wrap' || el.children.length === 0) return []
  let sum = 0
  for (const child of el.children) {
    const childStyle = getComputedStyle(child)
    const fixed = px(childStyle.width) ?? px(childStyle.minWidth)
    if (fixed === undefined || (px(childStyle.flexShrink) !== undefined && childStyle.flexShrink !== '0')) return []
    sum += fixed
  }
  return sum > width + 0.5 ? [`${nameOf(el)} fixed children add up to ${String(sum)} px on a ${String(width)} px screen`] : []
}

export function declaredOverflow(root: Element, width: number): string[] {
  const bad: string[] = []
  for (const el of root.querySelectorAll('*')) {
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.position === 'absolute' || style.position === 'fixed') continue
    if (scrolls(el.parentElement ?? el)) continue
    bad.push(...wideProps(el, style, width), ...fixedRow(el, style, width))
  }
  return bad
}

function Probe(): React.JSX.Element {
  const layout = useLayout()
  return <span data-testid="probe" data-mode={layout.mode} data-phone={String(layout.phoneLandscape)} />
}

interface Scenario {
  name: string
  show(cell: Cell): Promise<Element>
}

const scenarios: Scenario[] = [
  {
    name: 'list with folders',
    async show(cell) {
      const rig = await controlRig({
        open: false,
        sidebar: true,
        width: cell.width,
        fontScale: cell.font,
        folders: [folder('a', 'Work'), folder('b', 'Lab')],
      })
      return rig.view.container
    },
  },
  {
    name: 'santral cards',
    async show(cell) {
      const rig = await controlRig({ width: cell.width, fontScale: cell.font, folders: [folder('h', 'Hidden', { hidden: true })] })
      return rig.view.container
    },
  },
  ...(['quota', 'devices', 'settings', 'sessions'] as const).map((section): Scenario => ({
    name: `santral ${section}`,
    async show(cell) {
      const rig = await controlRig({ width: cell.width, fontScale: cell.font, section })
      return rig.view.container
    },
  })),
  {
    name: 'santral jobs',
    async show(cell) {
      const rig = await controlRig({ width: cell.width, fontScale: cell.font, section: 'jobs', dashboard: dashboard({ jobs: [...JOBS, LONG_JOB] }) })
      return rig.view.container
    },
  },
  {
    name: 'new session dialog',
    async show(cell) {
      const rig = await flowOpened({ width: cell.width, fontScale: cell.font })
      return rig.view.container
    },
  },
  {
    name: 'repo wizard',
    async show(cell) {
      const rig = await controlRig({ width: cell.width, fontScale: cell.font })
      rig.press('ctl-repo')
      await chatFlush()
      return rig.view.container
    },
  },
  {
    name: 'resume dialog',
    async show(cell) {
      const rig = await controlRig({ width: cell.width, fontScale: cell.font })
      rig.press('ctl-resume')
      await chatFlush()
      return rig.view.container
    },
  },
  {
    name: 'chat with composer',
    async show(cell) {
      const rig = chatRig({ width: cell.width, fontScale: cell.font, history: { 1: conversationMessages(12) } })
      await rig.open(1)
      return rig.view.container
    },
  },
  {
    name: 'image viewer',
    async show(cell) {
      const rig = chatRig({ width: cell.width, fontScale: cell.font, history: { 1: [picture(1), picture(2)] } })
      await rig.open(1)
      const thumb = rig.view.queryAllByTestId('file-image')[0]?.firstElementChild
      if (thumb === undefined || thumb === null) throw new Error('missing thumbnail')
      act(() => {
        fireEvent.click(thumb)
      })
      await chatFlush()
      return rig.view.container
    },
  },
  {
    name: 'terminal',
    async show(cell) {
      const rig = termRig({ width: cell.width, fontScale: cell.font })
      rig.open()
      await chatFlush()
      return rig.view.container
    },
  },
  {
    name: 'pair screens',
    show(cell) {
      const pending = { hub: 'hub.example.test' }
      const view = renderUi(
        <>
          <PairScreen onSubmit={() => true} />
          <ConfirmScreen
            view={{ pending, badLink: false, current: undefined, error: undefined, working: false }}
            onConfirm={() => undefined}
            onCancel={() => undefined}
          />
          <RevokedScreen onPairAgain={() => undefined} />
          <OutdatedScreen onLogout={() => undefined} />
        </>,
        { width: cell.width, fontScale: cell.font },
      )
      return Promise.resolve(view.container)
    },
  },
]

describe('layout matrix: every screen at every width, orientation and font scale', () => {
  for (const scenario of scenarios) {
    for (const cell of cells) {
      test(`${scenario.name} at ${label(cell)} renders without anything declared wider than the screen`, async () => {
        const restore = setScreen(cell)
        try {
          const root = await scenario.show(cell)
          expect(declaredOverflow(root, cell.width)).toEqual([])
        } finally {
          restore()
        }
      })
    }
  }

  for (const cell of cells) {
    test(`the layout mode at ${label(cell)} is narrow up to 720 px and on a touch screen no taller than ${String(PHONE_LANDSCAPE_HEIGHT)} px`, () => {
      const restore = setScreen(cell)
      try {
        const view = renderUi(<Probe />, { width: cell.width, fontScale: cell.font })
        const probe = view.getByTestId('probe')
        const expected = cell.width <= 720 || (cell.touch && cell.height <= PHONE_LANDSCAPE_HEIGHT && cell.width > cell.height)
        expect(probe.getAttribute('data-mode')).toBe(expected ? 'narrow' : 'wide')
        expect(probe.getAttribute('data-phone')).toBe(String(cell.touch && cell.height <= PHONE_LANDSCAPE_HEIGHT && cell.width > cell.height))
      } finally {
        restore()
      }
    })
  }
})

test('the overflow check flags a box declared wider than the screen and a row of fixed boxes that cannot fit', () => {
  const wide = renderUi(<View style={{ width: 500, height: 10 }} />, { width: 360 })
  expect(declaredOverflow(wide.container, 360).length).toBeGreaterThan(0)
  cleanup()
  const row = renderUi(
    <View style={{ flexDirection: 'row' }}>
      <View style={{ width: 200, height: 10 }} />
      <View style={{ width: 200, height: 10 }} />
    </View>,
    { width: 360 },
  )
  expect(declaredOverflow(row.container, 360).length).toBeGreaterThan(0)
})

const KEYBOARD_PX = 320

async function withKeyboard(orientation: 'portrait' | 'landscape'): Promise<void> {
  const cell = cells.find((item) => item.width === (orientation === 'portrait' ? 195 : 422) && item.font === 2 && item.orientation === orientation)
  if (cell === undefined) throw new Error('missing cell')
  const restore = setScreen(cell)
  try {
    const history = conversationMessages(30)
    const rig = chatRig({ width: cell.width, fontScale: 2, history: { 1: history }, host: { platform: 'android' } })
    await rig.open(1)
    const last = history.at(-1)?.id
    expect(rig.ids().at(-1)).toBe(last)
    expect(rig.view.queryByTestId('chat-head')).not.toBeNull()
    Object.assign(window, { visualViewport: { height: cell.height - KEYBOARD_PX, addEventListener: () => undefined, removeEventListener: () => undefined } })
    act(() => {
      rig.view.getByTestId('composer-input').focus()
    })
    await chatFlush()
    expect(rig.view.queryByTestId('composer-input')).not.toBeNull()
    expect(rig.ids().at(-1)).toBe(last)
    expect(rig.view.queryByTestId('down')).toBeNull()
    expect(rig.view.getByTestId('chat-view').lastElementChild).toBe(rig.view.getByTestId('composer'))
    expect(rig.view.queryByTestId('chat-head') === null).toBe(orientation === 'landscape')
  } finally {
    Object.assign(window, { visualViewport: null })
    restore()
  }
}

test('keeps the composer and the last message visible with the keyboard open in portrait and landscape at 200% font', async () => {
  await withKeyboard('portrait')
  cleanup()
  await withKeyboard('landscape')
})
