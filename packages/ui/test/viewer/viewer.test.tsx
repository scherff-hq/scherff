import { expect, test } from 'bun:test'
import { en } from '@scherff/client'
import { message } from '../support'
import { chatRig } from '../chat/support'
import { CONV, click, flush, image, openAt, opened, picture, press, surface, ulid, viewer } from './support'
import type { Rig } from './support'

const mixed = () => [picture(1), message(2, ulid(CONV)), picture(3), picture(4, 'image/svg+xml'), picture(5)]

const src = (rig: Rig): string => image(rig).getAttribute('src') ?? ''
const file = (n: number): string => `http://127.0.0.1/api/files/${ulid(n)}`
const button = (rig: Rig, id: string): HTMLElement => rig.view.getByTestId(id)

test('clicking an image opens the viewer on it with a counter over the raster images only', async () => {
  const rig = await opened(mixed())
  expect(rig.view.queryAllByTestId('file-image').length).toBe(3)
  await openAt(rig, 1)
  expect(src(rig)).toBe(file(103))
  expect(rig.view.getByTestId('viewer-count').textContent).toBe(en['viewer.count'].replace('{n}', '2').replace('{total}', '3'))
  expect(viewer(rig)?.getAttribute('role')).toBe('dialog')
})

test('next and previous move through the images and stop at the ends', async () => {
  const rig = await opened(mixed())
  await openAt(rig, 0)
  expect(rig.view.queryByTestId('viewer-prev')).toBeNull()
  click(button(rig, 'viewer-next'))
  click(button(rig, 'viewer-prev'))
  expect(src(rig)).toBe(file(101))
  click(button(rig, 'viewer-next'))
  await flush()
  click(button(rig, 'viewer-next'))
  await flush()
  expect(src(rig)).toBe(file(105))
  expect(rig.view.queryByTestId('viewer-next')).toBeNull()
})

test('arrow keys navigate and Escape closes', async () => {
  const rig = await opened(mixed())
  await openAt(rig, 1)
  press('ArrowLeft')
  await flush()
  expect(src(rig)).toBe(file(101))
  press('ArrowRight')
  await flush()
  expect(src(rig)).toBe(file(103))
  press('Escape')
  expect(viewer(rig)).toBeNull()
})

test('the close button and a click on the backdrop close it, and leaving the conversation closes it too', async () => {
  const rig = await opened(mixed())
  await openAt(rig, 0)
  click(button(rig, 'viewer-close'))
  expect(viewer(rig)).toBeNull()
  await openAt(rig, 0)
  click(surface(rig))
  expect(viewer(rig)).toBeNull()
  await openAt(rig, 0)
  await rig.open(2)
  expect(viewer(rig)).toBeNull()
})

test('the bar shows the name, the sender with the time and a download button that asks the host for the picture', async () => {
  const saved: string[][] = []
  const rig = chatRig({
    history: { 1: [picture(1, 'image/png', { author: { kind: 'user' } }), picture(2)] },
    host: {
      download: (id, name) => {
        saved.push([id, name])
        return Promise.resolve()
      },
    },
  })
  await rig.open(CONV)
  await openAt(rig, 0)
  expect(rig.view.getByTestId('viewer-name').textContent).toBe('p1.png')
  expect(rig.view.getByTestId('viewer-sub').textContent).toMatch(new RegExp(`^${en['viewer.you']} · \\d`))
  const link = rig.view.getByTestId('viewer-download')
  expect(link.getAttribute('href')).toBeNull()
  click(link)
  expect(saved).toEqual([[ulid(101), 'p1.png']])
  click(button(rig, 'viewer-next'))
  await flush()
  expect(rig.view.getByTestId('viewer-sub').textContent).not.toContain(en['viewer.you'])
})

test('a download the host could not finish shows a warning toast', async () => {
  const rig = chatRig({
    history: { 1: [picture(1)] },
    host: { download: () => Promise.reject(new Error('gone')) },
  })
  await rig.open(CONV)
  await openAt(rig, 0)
  click(rig.view.getByTestId('viewer-download'))
  await flush()
  expect(rig.toasts).toEqual([en['download.failed']])
})

test('a single picture shows no counter and no arrows', async () => {
  const rig = await opened([picture(1)])
  await openAt(rig, 0)
  expect([rig.view.queryByTestId('viewer-count'), rig.view.queryByTestId('viewer-prev'), rig.view.queryByTestId('viewer-next')]).toEqual([null, null, null])
})

test('the controls carry the viewer labels', async () => {
  const rig = await opened([picture(1), picture(2)])
  await openAt(rig, 0)
  expect(button(rig, 'viewer-close').getAttribute('aria-label')).toBe(en['viewer.close'])
  expect(button(rig, 'viewer-next').getAttribute('aria-label')).toBe(en['viewer.next'])
  expect(rig.view.getByTestId('viewer-download').getAttribute('aria-label')).toBe(en['viewer.download'])
})
