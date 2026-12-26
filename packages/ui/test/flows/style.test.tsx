import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup } from '@testing-library/react'
import { en, setUiLocale } from '@scherff/client'
import { motion } from '../../src/theme/motion'
import { tokens } from '../../src/theme/tokens'
import { must } from '../list/support'
import { CLAUDE, addAccount, card, chip, controlRig, dashboard, deliver, flush, focus, key, machines, opened, openRow, quotaRig, type } from './support'
import type { ControlRig } from './support'

afterEach(() => {
  cleanup()
  setUiLocale('en')
})

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

const solid = (hex: string): string => `rgba(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')}, 1.00)`

test('the dialogs are a fixed dimmed layer above the santral that fades in with the old fade and pop', async () => {
  const rig = await opened()
  const layer = css(rig.one('newses-layer'))
  expect([layer.position, layer.zIndex, layer.backgroundColor]).toEqual(['fixed', '60', 'rgba(0, 0, 0, 0.60)'])
  expect(layer.animationName).not.toBe('none')
  expect(motion.animations.dialogFade.keyframes).toBe('fade-in')
  expect(motion.animations.sendBoxPop.keyframes).toBe('pop')
  const box = css(rig.one('newses-box'))
  expect([box.maxWidth, box.borderRadius, box.backgroundColor]).toEqual(['420px', '14px', solid(tokens.color.panel)])
  expect(box.animationName).not.toBe('none')
})

test('the resume dialog is wider and its list is capped at 320 px', async () => {
  const rig = await controlRig()
  rig.press('ctl-resume')
  await flush()
  expect(css(rig.one('resumeses-box')).maxWidth).toBe('560px')
  expect(css(rig.one('rs-list')).maxHeight).toBe('320px')
})

test('the folder list is capped at 168 px', async () => {
  const rig = await opened({ folders: [{ id: 'f1', name: 'Work', parentId: null }] })
  focus(rig, 'ns-group-search')
  expect(css(rig.one('ns-group')).maxHeight).toBe('168px')
})

test('the agents share one strip and the picked one carries the accent', async () => {
  const [first, ...rest] = machines()
  const second = { ...CLAUDE, id: 'codex', label: 'Codex' }
  const rig = await opened({ dashboard: dashboard({ machines: [{ ...first, providers: [CLAUDE, second] }, ...rest] as never }) })
  const strip = rig.one('ns-provider')
  expect([css(strip).flexDirection, css(strip).backgroundColor]).toEqual(['row', solid(tokens.color.field)])
  expect(css(strip.querySelector('[data-on=true]')).backgroundColor).toBe(solid(tokens.color.accent))
})

test('an open row lists its options with a tick on the picked one and scrolls when long', async () => {
  const rig = await opened()
  openRow(rig, 'ns-fav')
  const ticks = [...rig.one('ns-fav').querySelectorAll('[data-testid=choice-tick]')].map((node) => node.querySelectorAll('svg').length)
  expect(ticks).toEqual([1, 0])
  expect(css(rig.one('ns-fav')).maxHeight).toBe('280px')
})

test('the footer buttons are upper case, the start button is the accent colour and dims while disabled', async () => {
  const rig = await opened()
  const start = css(rig.one('ns-start'))
  expect([start.backgroundColor, start.paddingTop, start.paddingLeft, start.borderRadius]).toEqual([solid(tokens.color.accent), '9px', '18px', '10px'])
  expect(css(rig.one('ns-start').firstElementChild).textTransform).toBe('uppercase')
  chip(rig, 'ns-machine', 'm3')
  expect(css(rig.one('ns-start')).opacity).toBe('0.5')
})

test('the login dialog is a bottom sheet on narrow screens and a centred card on wide ones', async () => {
  const wide = await quotaRig({ width: 1280 })
  await addAccount(wide)
  expect(css(wide.one('logindlg-box')).maxWidth).toBe('420px')
  expect(css(wide.one('logindlg')).justifyContent).toBe('center')
  cleanup()
  const narrow = await quotaRig({ width: 390 })
  await addAccount(narrow)
  const box = css(narrow.one('logindlg-box'))
  expect([box.maxWidth, box.borderBottomLeftRadius, box.borderTopLeftRadius]).toEqual(['100%', '0px', '14px'])
  expect(css(narrow.one('logindlg')).justifyContent).toBe('flex-end')
})

test('the status line is hidden without a message, dim while busy and the error colour on a failure', async () => {
  const rig = await quotaRig()
  await addAccount(rig)
  expect(css(rig.one('login-status')).display).toBe('none')
  deliver(rig, card(10, 'https://claude.ai/x', true))
  type(rig, 'login-code', 'abc')
  rig.result.value = { ok: false, code: 'offline' }
  rig.press('login-send')
  await flush()
  expect(css(rig.one('login-status')).color).toBe(solid(tokens.color.err))
})

test('an unreachable link keeps the open button dimmed and inert', async () => {
  const rig = await quotaRig()
  await addAccount(rig)
  const open = css(rig.one('login-open'))
  expect([open.opacity, open.pointerEvents]).toEqual(['0.5', 'none'])
})

test('the wizard column is centred at 960 px and its bubble is an incoming bubble with the tail', async () => {
  const rig = await controlRig()
  rig.press('ctl-repo')
  await flush()
  const flow = css(rig.one('flow'))
  expect([flow.maxWidth, flow.paddingLeft]).toEqual(['960px', '12px'])
  const bubble = css(rig.one('flow-bubble'))
  expect([bubble.backgroundColor, bubble.borderBottomLeftRadius]).toEqual([solid(tokens.color.in), '4px'])
  expect(rig.one('flow-bubble').querySelectorAll('svg').length).toBe(1)
})

test('Escape inside a dialog closes only the dialog and not the santral behind it', async () => {
  const rig = await opened()
  key(rig, 'ns-name', 'Escape')
  expect(rig.all('newses').length).toBe(0)
  expect(rig.all('santral').length).toBe(1)
})

test('the name label and the placeholders come from the catalog', async () => {
  const rig = await opened()
  openRow(rig, 'ns-name')
  expect(rig.one('newses').textContent).toContain(en['new.name_label'])
  expect(rig.one('ns-name').getAttribute('placeholder')).toBe(en['new.name'])
  expect(rig.one('ns-group-search').getAttribute('placeholder')).toBe(en['new.group_search'])
})

test('the backdrop closes the dialog on mouse down but a press inside the box does not', async () => {
  const rig = await opened()
  act(() => {
    rig.one('newses-box').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  expect(rig.all('newses').length).toBe(1)
  act(() => {
    rig.one('newses-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  })
  expect(rig.all('newses').length).toBe(0)
})

test('Enter in the folder search picks the first match and does not start the session', async () => {
  const rig: ControlRig = await opened({ folders: [{ id: 'f1', name: 'Work', parentId: null }] })
  type(rig, 'ns-group-search', 'wor')
  key(rig, 'ns-group-search', 'Enter')
  await flush()
  expect(rig.intents()).toEqual([])
  expect(rig.all('ns-group').length).toBe(1)
  rig.press('ns-start')
  await flush()
  const sent = rig.fake.calls.find((call) => call.path === 'intent' && (call.body as { type?: string }).type === 'perform')
  expect((sent?.body as { folderId?: string }).folderId).toBe('f1')
})

test('pressing the chosen option again changes nothing', async () => {
  const rig = await opened()
  chip(rig, 'ns-fav', '/work/api')
  openRow(rig, 'ns-fav')
  expect(
    [...rig.one('ns-fav').querySelectorAll('[data-testid=choice]')]
      .filter((node) => node.getAttribute('data-on') === 'true')
      .map((node) => node.getAttribute('data-id')),
  ).toEqual(['/work/api'])
})

test('dialog fields are 36 px tall like the old dialogs', async () => {
  const rig = await opened()
  openRow(rig, 'ns-name')
  expect(css(rig.one('ns-name')).height).toBe('36px')
})

test('the repo address input keeps the plain browser look of the old panel', async () => {
  const rig = await controlRig()
  rig.press('ctl-repo')
  await flush()
  rig.press(must([...rig.one('flow').querySelectorAll<HTMLElement>('[data-testid=action]')].find((el) => el.textContent === '🖥 mac')))
  rig.press(must([...rig.one('flow').querySelectorAll<HTMLElement>('[data-testid=action]')].find((el) => el.textContent === en['wizard.type_address'])))
  const input = css(rig.one('flow-address'))
  expect([input.height, input.borderRadius, input.backgroundColor, input.color, input.marginTop]).toEqual([
    '21px',
    '0px',
    solid('#ffffff'),
    solid('#000000'),
    '0px',
  ])
})

test('the footer buttons sit outside the scrolling body so a keyboard cannot cover them', async () => {
  const rig = await opened()
  const box = must(rig.one('newses-box'))
  const foot = must(rig.one('newses-foot'))
  const title = must(rig.one('newses-title'))
  expect(foot.parentElement).toBe(box)
  expect(title.parentElement?.parentElement?.parentElement).toBe(box)
  expect(foot.contains(title)).toBe(false)
})
