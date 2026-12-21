import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { en } from '@scherff/client'
import { chatRig } from '../chat/support'
import type { PickedFile } from '../../src/host'
import { act, click, CONV, flush, input, intentsOf, message, type, ulid } from './support'

function picked(name: string, type: string): PickedFile {
  const file = new File(['abc'], name, { type })
  return { name, type, size: 3, uri: type.startsWith('image/') ? 'blob:preview' : '', file }
}

async function opened(...choose: PickedFile[]) {
  const rig = chatRig({ host: { pickFiles: () => Promise.resolve(choose) } })
  await rig.open(CONV)
  return rig
}

type Rig = Awaited<ReturnType<typeof opened>>

async function attach(rig: Rig): Promise<void> {
  click(rig.view.getByTestId('composer-attach'))
  await flush()
}

const dialog = (rig: Rig) => rig.view.queryByTestId('senddlg')

test('choosing files opens a dialog with the typed text as caption and one tile per file', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'), picked('b.png', 'image/png'))
  type(rig, 'look at this')
  await attach(rig)
  expect(rig.view.queryAllByTestId('sd-item').length).toBe(2)
  expect(rig.view.getByTestId('sd-title').textContent).toBe(en['upload.title_many'].replace('{count}', '2'))
  expect((rig.view.getByTestId('sd-caption') as HTMLTextAreaElement).value).toBe('look at this')
  expect(rig.view.queryAllByTestId('sd-image').length).toBe(1)
  expect(input(rig).value).toBe('')
})

test('one image gets its own title', async () => {
  const rig = await opened(picked('b.png', 'image/png'))
  await attach(rig)
  expect(rig.view.getByTestId('sd-title').textContent).toBe(en['upload.title_image'])
})

test('the caption field is capped at forty percent of the screen and every tile keeps a base width so a picture cannot collapse', async () => {
  const rig = await opened(picked('b.png', 'image/png'))
  await attach(rig)
  expect(getComputedStyle(rig.view.getByTestId('sd-caption')).maxHeight).toBe(`${String(window.innerHeight * 0.4)}px`)
  expect(getComputedStyle(rig.view.getByTestId('sd-item')).flexBasis).toBe('120px')
})

test('one file gets its own title and its tile shows the name and size', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  await attach(rig)
  expect(rig.view.getByTestId('sd-title').textContent).toBe(en['upload.title_file'])
  expect(rig.view.getByTestId('sd-name').textContent).toBe('a.txt')
  expect(rig.view.getByTestId('sd-size').textContent).toBe('3 B')
})

test('sending stages every file and then sends them as one message with the caption', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'), picked('b.png', 'image/png'))
  await attach(rig)
  act(() => {
    fireEvent.change(rig.view.getByTestId('sd-caption'), { target: { value: 'cap' } })
  })
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  expect(dialog(rig)).toBeNull()
  expect(rig.uploads.map((form) => (form.get('file') as File).name)).toEqual(['a.txt', 'b.png'])
  expect(intentsOf(rig)).toEqual([{ type: 'sendFiles', conversationId: ulid(CONV), fileIds: [ulid(701), ulid(702)], caption: 'cap' }])
})

test('a file that is refused is named in the toast and the others still go out in one message', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'), picked('b.png', 'image/png'))
  rig.stage.refuse = 'a.txt'
  await attach(rig)
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  expect(rig.toasts).toHaveLength(1)
  expect(rig.toasts[0]).toStartWith('a.txt: ')
  expect(intentsOf(rig)).toEqual([{ type: 'sendFiles', conversationId: ulid(CONV), fileIds: [ulid(702)] }])
})

test('when nothing could be sent the caption returns to the input', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  rig.stage.refuse = 'a.txt'
  type(rig, 'keep me')
  await attach(rig)
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  expect(intentsOf(rig)).toEqual([])
  expect(input(rig).value).toBe('keep me')
})

test('Enter in the caption sends and Shift+Enter does not', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  await attach(rig)
  act(() => {
    fireEvent.keyDown(rig.view.getByTestId('sd-caption'), { key: 'Enter', shiftKey: true })
  })
  expect(dialog(rig)).not.toBeNull()
  act(() => {
    fireEvent.keyDown(rig.view.getByTestId('sd-caption'), { key: 'Enter' })
  })
  await flush()
  expect(dialog(rig)).toBeNull()
  expect(rig.uploads.length).toBe(1)
})

test('a refused upload shows its notice and a failed one the catalog failure', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  rig.result.value = { ok: false, code: 'action_stale' }
  await attach(rig)
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  expect(rig.toasts.length).toBe(1)
  expect(rig.toasts[0]).not.toBe(en['upload.failed'])
  rig.fake.on('POST', 'files', () => ({ status: 500, body: { code: 'bad_request' } }))
  rig.result.status = 500
  await attach(rig)
  click(rig.view.getByTestId('sd-ok'))
  await flush()
  expect(rig.toasts.length).toBe(2)
})

test('removing the last tile closes the dialog and cancelling gives the caption back to the input', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  await attach(rig)
  click(rig.view.getByTestId('sd-remove'))
  expect(dialog(rig)).toBeNull()
  type(rig, 'kept')
  await attach(rig)
  expect(input(rig).value).toBe('')
  click(rig.view.getByTestId('sd-cancel'))
  expect(input(rig).value).toBe('kept')
  expect(rig.uploads.length).toBe(0)
})

test('clicking outside the box closes the dialog and gives the caption back', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  type(rig, 'outside')
  await attach(rig)
  click(rig.view.getByTestId('sd-backdrop'))
  expect(dialog(rig)).toBeNull()
  expect(input(rig).value).toBe('outside')
})

test('Escape closes the dialog', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  await attach(rig)
  act(() => {
    fireEvent.keyDown(rig.view.getByTestId('sd-caption'), { key: 'Escape' })
  })
  expect(dialog(rig)).toBeNull()
})

test('choosing files again while the dialog is open adds tiles to it', async () => {
  const rig = await opened(picked('a.txt', 'text/plain'))
  await attach(rig)
  await attach(rig)
  expect(rig.view.queryAllByTestId('sd-item').length).toBe(2)
})

test('pasting files into the input opens the dialog', async () => {
  const rig = await opened()
  act(() => {
    fireEvent.paste(input(rig), { clipboardData: { files: [new File(['abc'], 'shot.png', { type: 'image/png' })] } })
  })
  expect(rig.view.queryAllByTestId('sd-item').length).toBe(1)
})

test('pasting plain text does nothing special', async () => {
  const rig = await opened()
  act(() => {
    fireEvent.paste(input(rig), { clipboardData: { files: [] } })
  })
  expect(dialog(rig)).toBeNull()
})

test('dragging files over the pane shows the overlay and dropping opens the dialog', async () => {
  const rig = await opened()
  const pane = rig.view.getByTestId('dropzone')
  const transfer = { types: ['Files'], files: [new File(['abc'], 'a.txt', { type: 'text/plain' })] }
  act(() => {
    fireEvent.dragEnter(pane, { dataTransfer: transfer })
  })
  expect(rig.view.getByTestId('drop').textContent).toBe(en['upload.drop'])
  act(() => {
    fireEvent.drop(pane, { dataTransfer: transfer })
  })
  expect(rig.view.queryByTestId('drop')).toBeNull()
  expect(rig.view.queryAllByTestId('sd-item').length).toBe(1)
})

test('dragging something that is not a file shows nothing', async () => {
  const rig = await opened()
  act(() => {
    fireEvent.dragEnter(rig.view.getByTestId('dropzone'), { dataTransfer: { types: ['text/plain'], files: [] } })
  })
  expect(rig.view.queryByTestId('drop')).toBeNull()
})

test('the overlay switches itself off when the drag leaves without a drop event', async () => {
  const rig = await opened()
  act(() => {
    fireEvent.dragEnter(rig.view.getByTestId('dropzone'), { dataTransfer: { types: ['Files'], files: [] } })
  })
  expect(rig.view.queryByTestId('drop')).not.toBeNull()
  for (let round = 0; round < 6 && rig.view.queryByTestId('drop') !== null; round += 1) {
    act(() => {
      rig.timers.fire()
    })
  }
  expect(rig.view.queryByTestId('drop')).toBeNull()
})

test('the overlay is not shown and a drop is ignored while a viewer blocks it', async () => {
  const shot = message(1, ulid(CONV), { blocks: [{ type: 'file', fileId: ulid(101), name: 'p.png', size: 10, mime: 'image/png' }] })
  const rig = chatRig({ history: { 1: [shot] } })
  await rig.open(CONV)
  click(rig.view.getByTestId('file-image').firstElementChild)
  await flush()
  expect(rig.view.queryByTestId('viewer')).not.toBeNull()
  const pane = rig.view.getByTestId('dropzone')
  const transfer = { types: ['Files'], files: [new File(['abc'], 'a.txt', { type: 'text/plain' })] }
  act(() => {
    fireEvent.dragEnter(pane, { dataTransfer: transfer })
    fireEvent.drop(pane, { dataTransfer: transfer })
  })
  expect(rig.view.queryByTestId('drop')).toBeNull()
  expect(dialog(rig)).toBeNull()
})
