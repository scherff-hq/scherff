import { expect, test } from 'bun:test'
import type { Block, Message } from '@scherff/sdk/browser'
import { en, setUiLocale } from '@scherff/client'
import { fireEvent } from '@testing-library/react'
import { BlockView } from '../../src/chat/Blocks'
import { BubbleContext } from '../../src/chat/bubble-context'
import { HostContext } from '../../src/host'
import type { UiHost } from '../../src/host'
import { InlineMedia } from '../../src/media/Inline'
import { renderUi } from '../render'
import { fakeHost } from '../host'
import { sessionWrap } from '../support'
import { act, flush, ulid } from '../chat/support'

const holder = { id: ulid(60), conversationId: ulid(1), author: { kind: 'user' }, blocks: [], createdAt: 1 } as unknown as Message
const POSTER = `http://127.0.0.1/api/files/${ulid(52)}/poster`

function block(name: string, mime: string): Block {
  return { type: 'file', fileId: ulid(52), name, size: 4096, mime }
}

function mountWeb(item: Block, host: Partial<UiHost> = {}): ReturnType<typeof renderUi> {
  setUiLocale('en')
  return renderUi(
    sessionWrap(
      <BubbleContext.Provider value={{ own: false, locale: 'en', id: holder.id }}>
        <BlockView block={item} message={holder} />
      </BubbleContext.Provider>,
      { host },
    ).element,
    { host },
  )
}

function opened(): Partial<UiHost> {
  const storage = fakeHost().storage
  void storage.set(`video.opened.${ulid(52)}`, '1')
  return { storage }
}

test('a web video asks for neither the file nor plays before play is pressed', async () => {
  const urls: string[] = []
  const view = mountWeb(block('clip.mp4', 'video/mp4'), {
    fileUrl: (id) => (urls.push(id), Promise.resolve(`http://127.0.0.1/api/files/${id}`)),
    posterUrl: (id) => Promise.resolve(`http://127.0.0.1/api/files/${id}/poster`),
  })
  await flush()
  expect(urls).toEqual([])
  const video = view.container.querySelector('video')
  expect(video?.getAttribute('preload')).toBe('none')
  expect(video?.getAttribute('src')).toBeNull()
  expect(video?.getAttribute('poster')).toBe(`http://127.0.0.1/api/files/${ulid(52)}/poster`)
  expect(video?.style.filter).toContain('blur')
})

test('a web video opened before shows its poster sharp', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'), { ...opened(), posterUrl: (id) => Promise.resolve(`http://127.0.0.1/api/files/${id}/poster`) })
  await flush()
  expect(view.container.querySelector('video')?.getAttribute('poster')).toContain('/poster')
  expect(view.container.querySelector('video')?.style.filter).toBe('')
})

test('a web video without a poster stays a black box', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'), { posterUrl: () => Promise.reject(new Error('404')) })
  await flush()
  expect(view.container.querySelector('video')?.hasAttribute('poster')).toBe(false)
})

test('the video is remembered once it can play, fetches it once and shows the slim bar', async () => {
  const urls: string[] = []
  const host = fakeHost()
  const view = mountWeb(block('clip.mp4', 'video/mp4'), {
    storage: host.storage,
    fileUrl: (id) => (urls.push(id), Promise.resolve(`http://127.0.0.1/api/files/${id}`)),
  })
  await flush()
  expect(view.queryByRole('button', { name: en['files.pause'] })).toBeNull()
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.play'] }))
  })
  await flush()
  expect(urls).toEqual([ulid(52)])
  expect(await host.storage.get(`video.opened.${ulid(52)}`)).toBeNull()
  const video = view.container.querySelector('video')
  act(() => {
    fireEvent.canPlay(view.getByLabelText('clip.mp4'))
  })
  await flush()
  expect(await host.storage.get(`video.opened.${ulid(52)}`)).toBe('1')
  expect(video?.getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
  expect(video?.hasAttribute('controls')).toBe(false)
  expect(video?.style.filter).toBe('')
  expect(view.getByRole('button', { name: en['files.mute'] })).toBeTruthy()
  expect(view.getByRole('slider', { name: en['files.seek'] })).toBeTruthy()
})

test('the slim bar toggles pause and mute on the video', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.play'] }))
  })
  await flush()
  const video = view.getByLabelText('clip.mp4') as HTMLVideoElement
  act(() => {
    fireEvent.canPlay(video)
  })
  const state = { paused: true }
  Object.defineProperty(video, 'paused', { get: () => state.paused, configurable: true })
  video.play = () => {
    state.paused = false
    fireEvent.play(video)
    return Promise.resolve()
  }
  video.pause = () => {
    state.paused = true
    fireEvent.pause(video)
  }
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.play'] }))
  })
  expect(state.paused).toBe(false)
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.pause'] }))
  })
  expect(state.paused).toBe(true)
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.mute'] }))
  })
  expect(video.muted).toBe(true)
  expect(view.getByRole('button', { name: en['files.unmute'] })).toBeTruthy()
})

async function startVideo(view: ReturnType<typeof renderUi>): Promise<HTMLVideoElement> {
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.play'] }))
  })
  await flush()
  return view.getByLabelText('clip.mp4') as HTMLVideoElement
}

test('a video that fails to load returns to play with a message, stays blurred and is fetched again on the next press', async () => {
  const urls: string[] = []
  const revoked: string[] = []
  const original = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
  Object.defineProperty(URL, 'revokeObjectURL', { value: (url: string) => void revoked.push(url), configurable: true, writable: true })
  const host = fakeHost()
  const view = mountWeb(block('clip.mp4', 'video/mp4'), {
    storage: host.storage,
    fileUrl: (id) => (urls.push(id), Promise.resolve(`blob:${String(urls.length)}`)),
  })
  await flush()
  const video = await startVideo(view)
  expect(video.getAttribute('src')).toBe('blob:1')
  act(() => {
    fireEvent.error(video)
  })
  await flush()
  expect(view.queryByRole('status')).toBeNull()
  expect(view.getByRole('alert').textContent).toBe(en['files.failed'])
  expect(view.getByRole('button', { name: en['files.play'] })).toBeTruthy()
  expect(revoked).toEqual(['blob:1'])
  expect(video.style.filter).toContain('blur')
  expect(await host.storage.get(`video.opened.${ulid(52)}`)).toBeNull()
  await startVideo(view)
  expect(urls.length).toBe(2)
  expect(view.getByLabelText('clip.mp4').getAttribute('src')).toBe('blob:2')
  expect(view.queryByRole('alert')).toBeNull()
  if (original !== undefined) Object.defineProperty(URL, 'revokeObjectURL', original)
})

test('a fetch that fails shows the message too', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'), { fileUrl: () => Promise.reject(new Error('offline')) })
  await flush()
  await startVideo(view)
  await flush()
  expect(view.getByRole('alert').textContent).toBe(en['files.failed'])
})

test('two tiles of one file and a remount share a single download', async () => {
  const urls: string[] = []
  const host = fakeHost({ fileUrl: (id) => (urls.push(id), new Promise<string>(() => undefined)) })
  const tiles = () => (
    <HostContext.Provider value={host}>
      <InlineMedia kind="video" fileId={ulid(52)} name="clip.mp4" />
      <InlineMedia kind="video" fileId={ulid(52)} name="clip.mp4" />
    </HostContext.Provider>
  )
  const first = renderUi(tiles(), { host })
  await flush()
  for (const play of first.getAllByRole('button', { name: en['files.play'] })) {
    act(() => {
      fireEvent.click(play)
    })
  }
  await flush()
  expect(urls.length).toBe(1)
  first.unmount()
  const second = renderUi(tiles(), { host })
  await flush()
  const [again] = second.getAllByRole('button', { name: en['files.play'] })
  act(() => {
    if (again !== undefined) fireEvent.click(again)
  })
  await flush()
  expect(urls.length).toBe(1)
})

test('a video played before does not start again when its tile mounts anew', async () => {
  const host = fakeHost({ fileUrl: (id) => Promise.resolve(`http://127.0.0.1/api/files/${id}`) })
  const tile = () => (
    <HostContext.Provider value={host}>
      <InlineMedia kind="video" fileId={ulid(52)} name="clip.mp4" />
    </HostContext.Provider>
  )
  const first = renderUi(tile(), { host })
  await flush()
  await startVideo(first)
  expect(first.getByLabelText('clip.mp4').getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
  first.unmount()
  const second = renderUi(tile(), { host })
  await flush()
  expect(second.getByLabelText('clip.mp4').getAttribute('src')).toBeNull()
  expect(second.getByRole('button', { name: en['files.play'] })).toBeTruthy()
})

test('the seek slider answers the arrow, home and end keys', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const video = await startVideo(view)
  Object.defineProperty(video, 'duration', { value: 100, configurable: true })
  Object.defineProperty(video, 'currentTime', { value: 50, writable: true, configurable: true })
  act(() => {
    fireEvent.canPlay(video)
  })
  const slider = view.getByRole('slider', { name: en['files.seek'] })
  const press = (key: string): boolean => fireEvent.keyDown(slider, { key })
  act(() => void press('ArrowRight'))
  expect(video.currentTime).toBe(55)
  act(() => void press('ArrowLeft'))
  act(() => void press('ArrowLeft'))
  expect(video.currentTime).toBe(45)
  act(() => void press('End'))
  expect(video.currentTime).toBe(100)
  act(() => void press('ArrowRight'))
  expect(video.currentTime).toBe(100)
  act(() => void press('Home'))
  expect(video.currentTime).toBe(0)
  act(() => void press('ArrowLeft'))
  expect(video.currentTime).toBe(0)
  expect(press('ArrowRight')).toBe(false)
  expect(press('a')).toBe(true)
})

test('after play a ring shows and the bar waits until the video can play', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'), { fileUrl: () => new Promise<string>(() => undefined) })
  await flush()
  await startVideo(view)
  expect(view.getByRole('status', { name: en['app.loading'] })).toBeTruthy()
  expect(view.queryByRole('slider')).toBeNull()
  expect(view.queryByRole('button', { name: en['files.play'] })).toBeNull()
})

test('the ring goes and the bar comes once the video can play', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const video = await startVideo(view)
  expect(view.getByRole('status')).toBeTruthy()
  act(() => {
    fireEvent.canPlay(video)
  })
  expect(view.queryByRole('status')).toBeNull()
  expect(view.getByRole('slider', { name: en['files.seek'] })).toBeTruthy()
})

test('a failed video fetch returns to the play button and can be pressed again', async () => {
  let calls = 0
  const view = mountWeb(block('clip.mp4', 'video/mp4'), {
    fileUrl: (id) => (calls++ === 0 ? Promise.reject(new Error('offline')) : Promise.resolve(`http://127.0.0.1/api/files/${id}`)),
  })
  await flush()
  await startVideo(view)
  await flush()
  expect(view.queryByRole('status')).toBeNull()
  expect(view.getByRole('button', { name: en['files.play'] })).toBeTruthy()
  const video = await startVideo(view)
  expect(calls).toBe(2)
  expect(video.getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
})

function elementPrototype(): Record<string, unknown> {
  let proto = Object.getPrototypeOf(document.createElement('div')) as object
  while (!Object.hasOwn(proto, 'querySelector')) proto = Object.getPrototypeOf(proto) as object
  return proto as Record<string, unknown>
}

function stubFullscreen(request: (() => Promise<void>) | undefined): () => void {
  const proto = elementPrototype()
  const before = proto.requestFullscreen
  const enabled = Object.getOwnPropertyDescriptor(document, 'fullscreenEnabled')
  Object.defineProperty(document, 'fullscreenEnabled', { value: request !== undefined, configurable: true })
  proto.requestFullscreen = request
  if (request === undefined) delete proto.requestFullscreen
  return () => {
    proto.requestFullscreen = before
    if (before === undefined) delete proto.requestFullscreen
    if (enabled === undefined) delete (document as unknown as Record<string, unknown>).fullscreenEnabled
    else Object.defineProperty(document, 'fullscreenEnabled', enabled)
  }
}

test('fullscreen asks the player box and a refused request is swallowed', async () => {
  const asked: Element[] = []
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const restore = stubFullscreen(function (this: Element) {
    asked.push(this)
    return Promise.reject(new Error('denied'))
  })
  const video = await startVideo(view)
  act(() => {
    fireEvent.canPlay(video)
  })
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.fullscreen'] }))
  })
  await flush()
  expect(asked.length).toBe(1)
  expect(asked[0] === video.parentElement).toBe(true)
  restore()
})

test('fullscreen throwing at once is swallowed too', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const restore = stubFullscreen(() => {
    throw new Error('disabled')
  })
  const video = await startVideo(view)
  act(() => {
    fireEvent.canPlay(video)
  })
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.fullscreen'] }))
  })
  restore()
})

test('without any fullscreen support the button is hidden', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const restore = stubFullscreen(undefined)
  const video = await startVideo(view)
  act(() => {
    fireEvent.canPlay(video)
  })
  expect(view.queryByRole('button', { name: en['files.fullscreen'] })).toBeNull()
  expect(view.getByRole('button', { name: en['files.mute'] })).toBeTruthy()
  restore()
})

test('the video enters the old webkit fullscreen when the box cannot', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const proto = Object.getPrototypeOf(document.createElement('video')) as Record<string, unknown>
  const entered: Element[] = []
  proto.webkitEnterFullscreen = function (this: Element) {
    entered.push(this)
  }
  const restore = stubFullscreen(undefined)
  const video = await startVideo(view)
  act(() => {
    fireEvent.canPlay(video)
  })
  act(() => {
    fireEvent.click(view.getByRole('button', { name: en['files.fullscreen'] }))
  })
  expect(entered.length).toBe(1)
  expect(entered[0] === video).toBe(true)
  delete proto.webkitEnterFullscreen
  restore()
})

test('in fullscreen the video fits the screen', async () => {
  const view = mountWeb(block('clip.mp4', 'video/mp4'))
  await flush()
  const restore = stubFullscreen(() => Promise.resolve())
  const video = await startVideo(view)
  expect(video.style.objectFit).toBe('')
  Object.defineProperty(document, 'fullscreenElement', { value: video.parentElement, configurable: true })
  act(() => {
    document.dispatchEvent(new CustomEvent('fullscreenchange'))
  })
  expect(video.style.objectFit).toBe('contain')
  expect(video.style.height).toBe('100%')
  expect(video.closest('div')?.style.height).toBe('100%')
  delete (document as unknown as Record<string, unknown>).fullscreenElement
  restore()
})

test('a poster that failed once is tried again by the next mounted tile', async () => {
  let calls = 0
  const host = fakeHost({ posterUrl: () => (calls++ === 0 ? Promise.reject(new Error('blip')) : Promise.resolve(POSTER)) })
  const tile = () => (
    <HostContext.Provider value={host}>
      <InlineMedia kind="video" fileId={ulid(52)} name="clip.mp4" />
    </HostContext.Provider>
  )
  const first = renderUi(tile(), { host })
  await flush()
  expect(first.container.querySelector('video')?.hasAttribute('poster')).toBe(false)
  first.unmount()
  const second = renderUi(tile(), { host })
  await flush()
  expect(second.container.querySelector('video')?.getAttribute('poster')).toBe(POSTER)
  expect(calls).toBe(2)
})

test('without local files a video falls back to the browser element and a document to the plain link', async () => {
  const mount = (item: Block) => mountWeb(item)
  const audio = mount(block('voice.ogg', 'audio/ogg'))
  await flush()
  expect(audio.container.querySelector('audio')?.getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
  const doc = mount(block('a.pdf', 'application/pdf'))
  expect(doc.getAllByRole('link').length).toBeGreaterThan(0)
})
