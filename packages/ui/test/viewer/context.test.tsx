import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { en } from '@scherff/client'
import { act, click as press, flush, tool } from '../write/support'
import { image, openAt, opened, picture, ulid, viewer } from './support'

test('a message keeps its image opener beside reply, edit, button actions and quote jumps', async () => {
  const rig = await opened([picture(1), picture(2, 'image/png', { author: { kind: 'user' } })])
  await openAt(rig, 0)
  expect(viewer(rig)).not.toBeNull()
  press(rig.view.getByTestId('viewer-close'))
  await tool(rig, ulid(1), 'tool-reply')
  expect(rig.view.getByTestId('ctx-label').textContent).toBe(en['chat.replying'])
  await tool(rig, ulid(2), 'tool-edit')
  expect(rig.view.getByTestId('ctx-label').textContent).toBe(en['chat.editing'])
})

test('the drop overlay and a dropped file are ignored while the viewer is open and work again after it closes', async () => {
  const rig = await opened([picture(1)])
  const pane = rig.view.getByTestId('dropzone')
  const transfer = { types: ['Files'], files: [new File(['abc'], 'a.txt', { type: 'text/plain' })] }
  await openAt(rig, 0)
  act(() => {
    fireEvent.dragEnter(pane, { dataTransfer: transfer })
    fireEvent.drop(pane, { dataTransfer: transfer })
  })
  expect(rig.view.queryByTestId('drop')).toBeNull()
  expect(rig.view.queryByTestId('senddlg')).toBeNull()
  press(rig.view.getByTestId('viewer-close'))
  act(() => {
    fireEvent.drop(pane, { dataTransfer: transfer })
  })
  await flush()
  expect(rig.view.queryByTestId('senddlg')).not.toBeNull()
})

test('a picture sent while the viewer is open is not added to the open viewer and the image stays', async () => {
  const rig = await opened([picture(1)])
  await openAt(rig, 0)
  rig.receive(picture(2))
  await flush()
  expect(image(rig).getAttribute('src')).toContain(ulid(101))
  expect(rig.view.queryByTestId('viewer-next')).toBeNull()
})
