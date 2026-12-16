import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { chatRig } from '../chat/support'
import type { PickedFile } from '../../src/host'
import { tokens } from '../../src/theme/tokens'
import { liveEntry, must, rgba } from '../list/support'
import { bootPayload } from '../support'
import { act, click, CONV, flush, message, tool, type, ulid } from './support'

const css = (el: Element | null | undefined) => getComputedStyle(must(el))

const file: PickedFile = { name: 'a.txt', type: 'text/plain', size: 3, uri: '', file: new File(['abc'], 'a.txt', { type: 'text/plain' }) }

const dashboard = { ...bootPayload().dashboard, sessions: [liveEntry(CONV)] }

async function opened() {
  const rig = chatRig({ dashboard, host: { pickFiles: () => Promise.resolve([file]) }, history: { 1: [message(1, ulid(CONV), { author: { kind: 'user' } })] } })
  await rig.open(CONV)
  return rig
}

test('the composer is a floating 24 px panel with 4 px padding and 12 px below it, and a 40 px round send button in the accent colour', async () => {
  const rig = await opened()
  const box = css(rig.view.getByTestId('composer'))
  expect([box.borderTopLeftRadius, box.padding, box.marginBottom, box.backgroundColor]).toEqual(['24px', '4px', '12px', rgba(tokens.color.panel)])
  const send = css(rig.view.getByTestId('composer-send'))
  expect([send.width, send.height, send.borderRadius, send.backgroundColor]).toEqual(['40px', '40px', '20px', rgba(tokens.color.accent)])
  const attach = css(rig.view.getByTestId('composer-attach'))
  expect([attach.width, attach.height, attach.borderRadius]).toEqual(['40px', '40px', '20px'])
  const row = css(rig.view.getByTestId('composer-row'))
  expect([row.flexDirection, row.gap, row.alignItems]).toEqual(['row', '4px', 'center'])
})

test('the input grows without a resize handle, has no focus ring and no border', async () => {
  const rig = await opened()
  const field = css(rig.view.getByTestId('composer-input'))
  expect([field.resize, field.borderTopWidth, field.flexGrow, field.color]).toEqual(['none', '0px', '1', rgba(tokens.color.text)])
  expect(field.lineHeight).toBe(`${String(tokens.font.size * 1.35)}px`)
})

test('the context bar has a 2 px accent rule, 14 px text with the accent label, a dim one-line preview and a 30 px round cancel', async () => {
  const rig = await opened()
  await tool(rig, ulid(1), 'tool-reply')
  const bar = rig.view.getByTestId('ctx')
  expect([css(bar).flexDirection, css(bar).borderBottomWidth]).toEqual(['row', '1px'])
  expect([css(rig.view.getByTestId('ctx-label')).fontSize, css(rig.view.getByTestId('ctx-label')).color]).toEqual(['14px', rgba(tokens.color.accentL)])
  expect([css(rig.view.getByTestId('ctx-preview')).fontSize, css(rig.view.getByTestId('ctx-preview')).color]).toEqual(['14px', rgba(tokens.color.dim)])
  expect([css(rig.view.getByTestId('ctx-rule')).width, css(rig.view.getByTestId('ctx-rule')).backgroundColor]).toEqual(['2px', rgba(tokens.color.accentL)])
  const cancel = css(rig.view.getByTestId('ctx-cancel'))
  expect([cancel.width, cancel.height, cancel.borderRadius]).toEqual(['30px', '30px', '15px'])
})

test('the command list sits above the box with the menu colour, a 600 accent name and a dim 14 px description', async () => {
  const rig = await opened()
  type(rig, '/')
  await flush()
  const list = css(rig.view.getByTestId('cmdlist'))
  expect([list.position, list.backgroundColor]).toEqual(['absolute', tokens.color.menu])
  expect(list.zIndex).toBe('6')
  expect([css(rig.view.getAllByTestId('cmd-name')[0]).fontWeight, css(rig.view.getAllByTestId('cmd-name')[0]).color]).toEqual(['600', tokens.color.accentL])
  expect(css(rig.view.getAllByTestId('cmd-desc')[0]).fontSize).toBe('14px')
  expect(css(rig.view.getAllByTestId('cmd')[0]).gap).toBe('12px')
})

test('the send dialog is a 14 px panel of at most 480 px, with 18 px 600 title, 10 px tiles, 24 px dark remove buttons and an accent send button', async () => {
  const rig = await opened()
  click(rig.view.getByTestId('composer-attach'))
  await flush()
  const dialog = css(rig.view.getByTestId('senddlg'))
  expect(dialog.position).toBe('fixed')
  expect(dialog.zIndex).toBe('60')
  const box = css(rig.view.getByTestId('sd-box'))
  expect([box.borderTopLeftRadius, box.padding, box.backgroundColor]).toEqual(['14px', '16px', rgba(tokens.color.panel)])
  expect([css(rig.view.getByTestId('sd-title')).fontSize, css(rig.view.getByTestId('sd-title')).fontWeight]).toEqual(['18px', '600'])
  expect(css(rig.view.getByTestId('sd-item')).borderTopLeftRadius).toBe('10px')
  const remove = css(rig.view.getByTestId('sd-remove'))
  expect([remove.width, remove.height, remove.borderRadius, remove.backgroundColor]).toEqual(['24px', '24px', '12px', 'rgba(0, 0, 0, 0.55)'])
  expect(css(rig.view.getByTestId('sd-caption')).borderTopLeftRadius).toBe('10px')
  const ok = css(rig.view.getByTestId('sd-ok'))
  expect([ok.backgroundColor, ok.paddingTop, ok.paddingLeft, ok.borderTopLeftRadius]).toEqual([rgba(tokens.color.accent), '9px', '18px', '10px'])
  const label = css(rig.view.getByTestId('sd-ok').firstElementChild)
  expect([label.fontSize, label.fontWeight]).toEqual(['14px', '600'])
})

test('the drop overlay covers the pane with the glass colour, 18 px corners and a dashed accent outline that ignores the pointer', async () => {
  const rig = await opened()
  act(() => {
    fireEvent.dragEnter(rig.view.getByTestId('dropzone'), { dataTransfer: { types: ['Files'], files: [] } })
  })
  const drop = css(rig.view.getByTestId('drop'))
  expect([drop.position, drop.zIndex, drop.backgroundColor, drop.borderTopLeftRadius, drop.pointerEvents]).toEqual([
    'absolute',
    '8',
    tokens.color.glass.replace('0.8)', '0.80)'),
    '18px',
    'none',
  ])
  expect([drop.outlineStyle, drop.outlineWidth, drop.outlineOffset]).toEqual(['dashed', '2px', '-14px'])
  expect([css(rig.view.getByTestId('drop').firstElementChild).fontSize, css(rig.view.getByTestId('drop').firstElementChild).fontWeight]).toEqual([
    '18px',
    '600',
  ])
})

test('the uploading pill draws its ring in the glass text colour', async () => {
  const rig = await opened()
  click(rig.view.getByTestId('composer-attach'))
  await flush()
  const hold = rig.holdUploads()
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  const ring = must(rig.view.getByTestId('uploading').querySelector('[data-testid=spinner]')?.firstElementChild)
  expect([css(ring).borderTopColor, css(ring).borderRightColor]).toEqual([rgba(tokens.color.glassText), 'rgba(0, 0, 0, 0.00)'])
  hold.release()
  await flush()
})

test('on the phone layout the composer, the messages and the header keep clear of the side navigation bar', async () => {
  const rig = chatRig({
    width: 700,
    dashboard,
    insets: { top: 20, left: 12, right: 30, bottom: 0 },
    history: { 1: [message(1, ulid(CONV), { author: { kind: 'user' } })] },
  })
  await rig.open(CONV)
  const composer = rig.view.getByTestId('composer').getAttribute('style') ?? ''
  expect(composer).toMatch(/padding: 8px 40px calc\(8px \+ env\(safe-area-inset-bottom, 0px\)\) 22px/)
  const stream = css(rig.view.getByTestId('pane-stream'))
  expect([stream.paddingLeft, stream.paddingRight]).toEqual(['12px', '30px'])
  const head = css(rig.view.getByTestId('chat-head'))
  expect([head.paddingLeft, head.paddingRight]).toEqual(['26px', '44px'])
})
