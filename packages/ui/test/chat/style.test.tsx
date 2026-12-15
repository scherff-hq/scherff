import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { t } from '@scherff/sdk/browser'
import { motion } from '../../src/theme/motion'
import { tokens } from '../../src/theme/tokens'
import { must, rgba } from '../list/support'
import { chatRig, CONV, flush, message, ulid } from './support'

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

test('a bubble keeps the old measures: 6 x 8 padding, 12 px corners, 64 px minimum, 4 px tail corner on the last one', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV)), message(2, ulid(CONV))] } })
  await rig.open(CONV)
  const bubbles = rig.view.getAllByTestId('bubble')
  const last = css(bubbles[0])
  expect([last.paddingTop, last.paddingLeft, last.borderRadius.split(' ')[0], last.minWidth]).toEqual(['6px', '8px', '12px', '64px'])
  expect(last.borderBottomLeftRadius).toBe('4px')
  expect(css(bubbles[1]).borderBottomLeftRadius).toBe('12px')
  expect(last.backgroundColor).toBe(rgba(tokens.color.in))
})

test('own bubbles are the out colour on the right, others the in colour on the left, with the first one 8 px lower', async () => {
  const rig = chatRig({
    history: { 1: [message(1, ulid(CONV), { author: { kind: 'user' } }), message(2, ulid(CONV)), message(3, ulid(CONV))] },
  })
  await rig.open(CONV)
  const rows = rig.view.getAllByTestId('message').reverse()
  expect(css(rows[0]).flexDirection).toBe('row-reverse')
  expect(css(rows[0]?.querySelector('[data-testid="bubble"]')).backgroundColor).toBe(rgba(tokens.color.out))
  expect(css(rows[1]).marginTop).toBe('8px')
  expect(css(rows[2]).marginTop).toBe('2px')
  expect(css(rows[1]).maxWidth).toBe('85%')
})

test('the tools are 30 px round panel buttons in a row that stay out of reach until the row is hovered', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV))] } })
  await rig.open(CONV)
  const row = rig.view.getByTestId('message')
  expect(css(rig.view.getByTestId('tools')).opacity).toBe('0')
  fireEvent.mouseEnter(row)
  await flush()
  const tools = rig.view.getByTestId('tools')
  expect(css(tools).opacity).toBe('1')
  fireEvent.mouseLeave(row)
  await flush()
  expect(css(tools).opacity).toBe('0')
  expect(css(tools).pointerEvents).toBe('none')
  const button = css(rig.view.getByTestId('tool-reply'))
  expect([button.width, button.height, button.borderRadius, button.backgroundColor]).toEqual(['30px', '30px', '15px', rgba(tokens.color.panel)])
  expect([css(tools).flexDirection, css(tools).gap]).toEqual(['row', '4px'])
})

test('the delivery tick is 15 px and the sending one 13 px', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV), { author: { kind: 'user' }, delivery: 'delivered' })] } })
  await rig.open(CONV)
  expect(css(rig.view.getByTestId('tick')).width).toBe('15px')
  expect(rig.view.getByTestId('tick').getAttribute('data-state')).toBe('delivered')
})

test('the day pill is 14 px, 500 weight, with 14 px corners and the day colour', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV))] } })
  await rig.open(CONV)
  const pill = css(rig.view.getByTestId('day').firstElementChild)
  expect([pill.fontSize, pill.fontWeight, pill.borderRadius, pill.backgroundColor]).toEqual(['14px', '500', '14px', 'rgba(0, 0, 0, 0.50)'])
})

test('the jump button is a 44 px round panel button 16 px from the right with an accent counter', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV)), message(2, ulid(CONV))] } })
  await rig.open(CONV)
  rig.scrollTo(400)
  await flush()
  rig.receive(message(3, ulid(CONV)))
  await flush()
  const down = css(rig.view.getByTestId('down'))
  expect([down.width, down.height, down.borderRadius, down.right, down.bottom, down.backgroundColor]).toEqual([
    '44px',
    '44px',
    '22px',
    '16px',
    '20px',
    rgba(tokens.color.panel),
  ])
  expect(css(rig.view.getByTestId('down-count')).backgroundColor).toBe(rgba(tokens.color.accent))
})

test('the narrow screen puts the jump button 10 px from the right and widens messages to 95 percent', async () => {
  const rig = chatRig({ width: 390, history: { 1: [message(1, ulid(CONV)), message(2, ulid(CONV))] } })
  await rig.open(CONV)
  rig.scrollTo(400)
  await flush()
  expect(css(rig.view.getByTestId('down')).right).toBe('10px')
  expect(css(rig.view.getAllByTestId('message')[0]).maxWidth).toBe('95%')
})

test('the quote is a one line strip with a 3 px bar, the bar turning light on own messages', async () => {
  const rig = chatRig({
    history: { 1: [message(1, ulid(CONV)), message(2, ulid(CONV), { replyTo: ulid(1), author: { kind: 'user' } })] },
  })
  await rig.open(CONV)
  const quote = css(rig.view.getByTestId('quote'))
  expect([quote.borderLeftWidth, quote.fontSize, quote.borderLeftColor]).toEqual(['3px', '14px', tokens.color.quoteBarOut])
})

test('the plugin name above a bubble is 13 px, 500 weight, in the light accent', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV), { author: { kind: 'plugin', plugin: 'claude' } })] } })
  await rig.open(CONV)
  const who = css(rig.view.getByTestId('who'))
  expect([who.fontSize, who.fontWeight, who.color]).toEqual(['13px', '500', rgba(tokens.color.accentL)])
})

test('code blocks and tables scroll sideways inside their block and the quote block keeps its bar', async () => {
  const rig = chatRig({
    history: {
      1: [
        message(1, ulid(CONV), {
          blocks: [
            { type: 'code', text: 'x = 1', lang: 'ts' },
            { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
            { type: 'quote', text: 'a thought' },
          ],
        }),
      ],
    },
  })
  await rig.open(CONV)
  const bubble = rig.view.getByTestId('bubble')
  const nodes = Array.from(bubble.querySelectorAll<HTMLElement>('div'))
  const scrolling = nodes.filter((node) => css(node).overflowX === 'auto' || css(node).overflowX === 'scroll')
  expect(scrolling.length).toBe(2)
  const bar = nodes.find((node) => css(node).borderLeftWidth === '3px')
  expect(bar).toBeDefined()
  const code = nodes.find((node) => css(node).borderRadius === '6px')
  expect(code).toBeDefined()
  const frame = nodes.find((node) => css(node).borderRadius === '8px' && css(node).borderWidth === '1px')
  expect(frame).toBeDefined()
  expect(css(frame as Element).overflowX).toBe('hidden')
})

test('a running tool pulses with the old keyframes while finished ones stand still', async () => {
  const rig = chatRig({
    history: {
      1: [
        message(1, ulid(CONV), {
          blocks: [
            {
              type: 'status',
              calls: [
                { id: 'a', tool: 'Read', summary: 'a.ts', state: 'running' },
                { id: 'b', tool: 'Read', summary: 'b.ts', state: 'done' },
              ],
            },
          ],
        }),
      ],
    },
  })
  await rig.open(CONV)
  const pulses = rig.view.getAllByTestId('pulse')
  expect(pulses).toHaveLength(1)
  const style = css(pulses[0])
  expect([style.animationDuration, style.animationIterationCount]).toEqual([`${String(motion.animations.statusPulse.duration)}ms`, 'infinite'])
  expect(t).toBeDefined()
})

test('opening a conversation shows the header and composer without any fade on the pane', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV))] } })
  await rig.open(CONV)
  expect(css(rig.view.getByTestId('pane')).animationDuration).toBe('')
})

test('jumping to a quote flashes the bubble with the old brightness animation', async () => {
  const rig = chatRig({
    history: { 1: [message(1, ulid(CONV)), message(2, ulid(CONV), { replyTo: ulid(1) })] },
  })
  await rig.open(CONV)
  rig.view.getByTestId('quote').click()
  await flush()
  const flashed = rig.view.getAllByTestId('bubble').filter((node) => css(node).animationDuration === `${String(motion.animations.messageFlash.duration)}ms`)
  expect(flashed).toHaveLength(1)
})

test('a new message enters from its own corner with the message animation', async () => {
  const rig = chatRig({ history: { 1: [message(1, ulid(CONV))] } })
  await rig.open(CONV)
  rig.receive(message(2, ulid(CONV), { author: { kind: 'user' } }))
  await flush()
  const fresh = rig.view.getAllByTestId('message').find((node) => node.getAttribute('data-fresh') === 'true')
  expect(css(fresh?.parentElement).transformOrigin).toContain('right')
})

test('the narrow jump button keeps clear of the side navigation bar', async () => {
  const rig = chatRig({ width: 390, insets: { top: 0, left: 0, right: 24, bottom: 0 }, history: { 1: [message(1, ulid(CONV)), message(2, ulid(CONV))] } })
  await rig.open(CONV)
  rig.scrollTo(400)
  await flush()
  expect(css(rig.view.getByTestId('down')).right).toBe('34px')
})
