import { expect, test } from 'bun:test'
import { fireEvent } from '@testing-library/react'
import { en } from '@scherff/client'
import { chatRig } from '../chat/support'
import type { Gallery, GalleryItem, PickedFile } from '../../src/host'
import { act, click, CONV, flush, input, intentsOf, message, type, ulid } from './support'

const item = (n: number, over: Partial<GalleryItem> = {}): GalleryItem => ({
  id: String(n),
  name: `p${String(n)}.jpg`,
  type: 'image/jpeg',
  size: 3,
  uri: `content://media/${String(n)}`,
  file: new Blob(['abc']),
  ...over,
})

const shot: PickedFile = { name: 'shot.jpg', type: 'image/jpeg', size: 3, uri: 'file:///cache/shot.jpg', file: new Blob(['abc']) }

async function sheet(over: Partial<Gallery> = {}, documents: PickedFile[] = []) {
  const gallery: Gallery = {
    access: () => Promise.resolve('all'),
    recent: () => Promise.resolve([item(1), item(2, { type: 'video/mp4', durationMs: 65_000 }), item(3)]),
    pick: () => Promise.resolve([]),
    capture: () => Promise.resolve(undefined),
    ...over,
  }
  const rig = chatRig({ host: { gallery, pickFiles: () => Promise.resolve(documents) } })
  await rig.open(CONV)
  type(rig, 'typed')
  click(rig.view.getByTestId('composer-attach'))
  await flush()
  return rig
}

type Rig = Awaited<ReturnType<typeof sheet>>

const tiles = (rig: Rig): HTMLElement[] => rig.view.queryAllByTestId('gallery-item')
const tile = (rig: Rig, at: number): HTMLElement => {
  const found = tiles(rig)[at]
  if (found === undefined) throw new Error('missing tile')
  return found
}
const orders = (rig: Rig): (string | null)[] => tiles(rig).map((node) => node.getAttribute('data-order'))

test('the attach button opens the sheet with the camera first and the newest media after it', async () => {
  const rig = await sheet()
  const list = rig.view.getByTestId('gallery-list')
  const order = [...list.querySelectorAll('[data-testid="gallery-camera"], [data-testid="gallery-item"]')].map((node) => node.getAttribute('data-testid'))
  expect(order).toEqual(['gallery-camera', 'gallery-item', 'gallery-item', 'gallery-item'])
  expect(tile(rig, 1).textContent).toContain('1:05')
  for (const id of ['attach-gallery', 'attach-camera', 'attach-document']) expect(rig.view.queryByTestId(id)).not.toBeNull()
  expect(rig.view.queryByTestId('attach-send')).toBeNull()
})

test('tapped tiles are numbered in the order of tapping, renumbered on removal and sent as one message with the typed text as caption', async () => {
  const rig = await sheet()
  click(tile(rig, 2))
  click(tile(rig, 0))
  click(tile(rig, 1))
  expect(orders(rig)).toEqual(['2', '3', '1'])
  click(tile(rig, 2))
  expect(orders(rig)).toEqual(['1', '2', '0'])
  expect((rig.view.getByTestId('attach-caption') as HTMLTextAreaElement).value).toBe('typed')
  click(rig.view.getByTestId('attach-send'))
  await flush()
  expect(rig.view.queryByTestId('attach-sheet')).toBeNull()
  expect(rig.uploads.map((form) => (form.get('file') as File).name)).toEqual(['p1.jpg', 'p2.jpg'])
  expect(intentsOf(rig)).toEqual([{ type: 'sendFiles', conversationId: ulid(CONV), fileIds: [ulid(701), ulid(702)], caption: 'typed' }])
  expect(input(rig).value).toBe('')
})

test('closing the sheet keeps the caption in the input and sends nothing', async () => {
  const rig = await sheet()
  click(tile(rig, 0))
  act(() => {
    fireEvent.change(rig.view.getByTestId('attach-caption'), { target: { value: 'changed' } })
  })
  click(rig.view.getByTestId('attach-backdrop'))
  await flush()
  expect(input(rig).value).toBe('changed')
  expect(rig.uploads).toEqual([])
})

test('a photo from the camera tile joins the chosen ones in the preview', async () => {
  const rig = await sheet({ capture: () => Promise.resolve(shot) })
  click(tile(rig, 0))
  click(rig.view.getByTestId('gallery-camera'))
  await flush()
  expect(rig.view.queryByTestId('attach-sheet')).toBeNull()
  expect(rig.view.queryAllByTestId('sd-item')).toHaveLength(2)
  expect((rig.view.getByTestId('sd-caption') as HTMLTextAreaElement).value).toBe('typed')
})

test('cancelling the camera leaves the sheet open and a refused camera says so in it', async () => {
  const answers = [undefined, 'denied' as const]
  const rig = await sheet({ capture: () => Promise.resolve(answers.shift()) })
  click(rig.view.getByTestId('attach-camera'))
  await flush()
  expect(rig.view.queryByTestId('attach-sheet')).not.toBeNull()
  expect(rig.view.queryByTestId('gallery-notice')).toBeNull()
  click(rig.view.getByTestId('attach-camera'))
  await flush()
  expect(rig.view.getByTestId('gallery-notice').textContent).toBe(en['attach.camera_denied'])
})

test('gallery and document choices open the preview with what was picked', async () => {
  const rig = await sheet({}, [{ name: 'a.pdf', type: 'application/pdf', size: 3, uri: '' }])
  click(rig.view.getByTestId('attach-document'))
  await flush()
  expect(rig.view.queryAllByTestId('sd-item')).toHaveLength(1)
})

test('without permission the camera and documents stay and the button asks again', async () => {
  const answers: ('denied' | 'some')[] = ['denied', 'some']
  const rig = await sheet({ access: () => Promise.resolve(answers.shift() ?? 'all') })
  expect(tiles(rig)).toHaveLength(0)
  expect(rig.view.queryByTestId('gallery-camera')).not.toBeNull()
  expect(rig.view.getByTestId('gallery-notice').textContent).toContain(en['attach.denied'])
  click(rig.view.getByTestId('gallery-ask'))
  await flush()
  expect(tiles(rig)).toHaveLength(3)
  expect(rig.view.getByTestId('gallery-notice').textContent).toContain(en['attach.some'])
})

test('a message with several files shows pictures as tiles and its caption once', async () => {
  const file = (n: number, mime: string, over = {}) => ({ type: 'file' as const, fileId: ulid(n), name: `f${String(n)}`, size: 1, mime, ...over })
  const album = message(1, ulid(CONV), { blocks: [file(101, 'image/png', { caption: 'trip' }), file(102, 'image/jpeg'), file(103, 'application/pdf')] })
  const rig = chatRig({ history: { 1: [album] } })
  await rig.open(CONV)
  const shown = rig.view.getByTestId('album')
  expect(shown.querySelectorAll('[data-testid="file-image"]')).toHaveLength(2)
  expect(shown.textContent.split('trip')).toHaveLength(2)
  expect(shown.textContent).toContain('f103')
})
