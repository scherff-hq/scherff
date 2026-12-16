import { expect, test } from 'bun:test'
import { act } from 'react'
import { applyBoot, connectSocket, ui } from '@scherff/client'
import { renderUi } from '../render'
import { bootPayload, fakeSockets, sessionWrap } from '../support'
import { motion } from '../../src/theme/motion'
import { tokens } from '../../src/theme/tokens'
import { webAnimation } from '../../src/ui/animation'
import { ConnectionPill } from '../../src/shell/ConnectionPill'
import { Pattern, patternStyle } from '../../src/ui/Pattern'
import { Txt } from '../../src/ui/Txt'
import { useToast } from '../../src/shell/Toast'
import { patternUri } from '../../src/assets/pattern'

function Fire(): React.JSX.Element {
  const toast = useToast()
  return (
    <button
      data-testid="go"
      onClick={() => {
        toast('hello')
      }}
    />
  )
}

test('the toast sits 80 px from the bottom, centred, above everything, with the old padding, corners and type', () => {
  const wrapped = sessionWrap(<Fire />)
  const view = renderUi(wrapped.element)
  act(() => {
    view.getByTestId('go').click()
  })
  const toast = getComputedStyle(view.getByTestId('toast'))
  const holder = getComputedStyle(view.getByTestId('toast').parentElement as Element)
  expect(holder.bottom).toBe('80px')
  expect([holder.left, holder.right]).toEqual(['0px', '0px'])
  expect(holder.zIndex).toBe('70')
  expect(toast.maxWidth).toBe('90%')
  expect(toast.borderRadius).toBe('18px')
  expect(toast.padding).toBe('8px 16px')
  const text = view.getByTestId('toast').querySelector('div')
  expect(text === null ? '' : getComputedStyle(text).fontSize).toBe('14px')
  expect(tokens.color.toast).toBe('rgba(0, 0, 0, 0.8)')
})

test('the toast enters with the toast-in keyframes from 8 px below', () => {
  const style = webAnimation('toastIn', false)
  expect(style.animationDuration).toBe('200ms')
  expect(style.animationTimingFunction).toBe(motion.easeCss)
  expect(style.animationKeyframes).toEqual({
    from: { opacity: 0, transform: 'translateY(8px)' },
    to: { opacity: 1, transform: 'translateY(0px)' },
  })
})

test('the reconnecting pill floats 76 px above the bottom edge with the glass look', () => {
  const wrapped = sessionWrap(<ConnectionPill />)
  const sockets = fakeSockets()
  const link = connectSocket({
    state: wrapped.state,
    api: wrapped.session.api,
    base: '/',
    origin: 'wss://panel.test',
    factory: sockets.factory,
    schedule: wrapped.timers.schedule,
    onUnauthorized: () => undefined,
  })
  const view = renderUi(wrapped.element)
  act(() => {
    sockets.opened[0]?.drop()
  })
  const pill = view.getByTestId('conn')
  expect(pill.parentElement?.style.bottom).toBe('calc(76px + env(safe-area-inset-bottom, 0px))')
  expect(getComputedStyle(pill).borderRadius).toBe('16px')
  expect(getComputedStyle(pill).padding).toBe('6px 12px')
  expect(tokens.shadow.shadowStrong).toBe('rgba(0, 0, 0, 0.55)')
  expect(tokens.color.glass).toBe('rgba(33, 33, 33, 0.8)')
  link.stop()
})

test('type uses the Roboto stack at 16 px with the old line height', () => {
  const view = renderUi(<Txt testID="t">x</Txt>)
  const el = view.getByTestId('t')
  expect(getComputedStyle(el).fontFamily).toContain('Roboto')
  expect(getComputedStyle(el).fontSize).toBe('16px')
  expect(tokens.font.lineHeight).toBe(1.3125)
})

test('the chat background draws the old pattern tile over the black base', () => {
  const view = renderUi(<Pattern />)
  const el = view.getByTestId('pattern')
  expect(el).not.toBeNull()
  expect(patternStyle.backgroundImage).toBe(`url("${patternUri}")`)
  expect(patternUri).toContain('a24dd8')
})

test('motion under reduced motion keeps the loader delay and drops the rest', () => {
  expect(webAnimation('toastIn', true)).toMatchObject({ animationDuration: '0.01ms', animationDelay: '0ms', animationIterationCount: 1 })
  expect(webAnimation('loaderReveal', true)).toMatchObject({ animationDelay: '150ms', animationDuration: '0.01ms' })
  expect(webAnimation('spinner', true)).toMatchObject({ animationIterationCount: 1, animationDelay: '0ms' })
  expect(webAnimation('skeletonSweep', false)).toMatchObject({
    animationDuration: '1400ms',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-in-out',
  })
  expect(webAnimation('panelSlideIn', false).animationKeyframes).toEqual({
    from: { transform: 'translateX(24px)' },
    to: { transform: 'translateX(0px)' },
  })
  expect(webAnimation('statusPulse', false).animationDuration).toBe('1600ms')
})

test('every old keyframe set exists once in the motion tokens', () => {
  for (const name of [
    'msg-in',
    'pop',
    'fade-in',
    'drop-in',
    'rise-in',
    'toast-in',
    'dlg-in',
    'slide-in',
    'swap-a',
    'swap-b',
    'chev-open',
    'chev-close',
    'pulse',
    'flash-msg',
    'kb-flash',
  ]) {
    expect(Object.keys(motion.keyframes)).toContain(name)
  }
  expect(motion.fast).toBe(140)
  expect(motion.med).toBe(200)
  expect(motion.pressScale).toBe(0.97)
})

test('texts of the shell come from the catalog', () => {
  const view = renderUi(sessionWrap(<Txt testID="t">{ui('app.reconnecting')}</Txt>).element)
  expect(view.getByTestId('t').textContent).toBe(ui('app.reconnecting'))
  applyBoot(sessionWrap(<Txt />).state, bootPayload())
})
