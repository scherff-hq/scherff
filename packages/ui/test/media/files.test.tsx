import { expect, test } from 'bun:test'
import type { Block, Message } from '@scherff/sdk/browser'
import { en, setUiLocale } from '@scherff/client'
import { fireEvent } from '@testing-library/react'
import { BlockView } from '../../src/chat/Blocks'
import { BubbleContext } from '../../src/chat/bubble-context'
import type { LocalFiles, PlayerProps } from '../../src/host'
import { renderUi } from '../render'
import { sessionWrap } from '../support'
import { act, flush, ulid } from '../chat/support'

const holder = { id: ulid(60), conversationId: ulid(1), author: { kind: 'user' }, blocks: [], createdAt: 1 } as unknown as Message

function block(name: string, mime: string): Block {
  return { type: 'file', fileId: ulid(52), name, size: 4096, mime }
}

interface Rig {
  calls: string[]
  toasts: string[]
  release: (uri: string) => void
  view: ReturnType<typeof renderUi>
}

function Probe({ uri, kind }: PlayerProps): React.JSX.Element {
  return <div data-testid={`player-${kind}`} data-uri={uri} />
}

function rig(item: Block, over: Partial<LocalFiles> = {}, cached?: string): Rig {
  setUiLocale('en')
  const calls: string[] = []
  const toasts: string[] = []
  const state: { release: (uri: string) => void } = { release: () => undefined }
  const files: LocalFiles = {
    cached: () => Promise.resolve(cached),
    fetch: (_id, name, options) => {
      calls.push(`fetch ${name}`)
      options.onProgress(1024, 4096)
      return new Promise<string>((resolve) => {
        state.release = resolve
      })
    },
    open: (uri, name) => (calls.push(`open ${uri} ${name}`), Promise.resolve()),
    share: (uri) => (calls.push(`share ${uri}`), Promise.resolve()),
    save: (uri) => (calls.push(`save ${uri}`), Promise.resolve()),
    Player: Probe,
    ...over,
  }
  const host = { files }
  const view = renderUi(
    sessionWrap(
      <BubbleContext.Provider value={{ own: false, locale: 'en', id: holder.id }}>
        <BlockView block={item} message={holder} />
      </BubbleContext.Provider>,
      { host, toast: (text) => void toasts.push(String(text)) },
    ).element,
    { host },
  )
  return {
    calls,
    toasts,
    view,
    release: (uri) => {
      state.release(uri)
    },
  }
}

interface FiberNode {
  memoizedProps?: Record<string, unknown>
  return?: FiberNode | null
}

function handlerOf(node: Element, name: string): () => void {
  const key = Object.keys(node).find((candidate) => candidate.startsWith('__reactFiber$'))
  let fiber: FiberNode | null | undefined = key === undefined ? undefined : (node as unknown as Record<string, FiberNode>)[key]
  while (fiber !== undefined && fiber !== null) {
    const found = fiber.memoizedProps?.[name]
    if (typeof found === 'function') return found as () => void
    fiber = fiber.return
  }
  throw new Error(`no ${name} handler`)
}

function press(node: Element): void {
  act(() => {
    fireEvent.click(node)
  })
}

test('tapping a document downloads it in the app with a progress ring and then opens it', async () => {
  const r = rig(block('report.pdf', 'application/pdf'))
  await flush()
  press(r.view.getByRole('button'))
  await flush()
  expect(r.view.getByTestId('file-ring').getAttribute('data-progress')).toBe('25')
  expect(r.view.container.textContent).toContain('1.0 KB')
  expect(r.view.getByRole('button').getAttribute('aria-label')).toBe(en['files.cancel'])
  await act(async () => {
    r.release('file:///cache/files/x/report.pdf')
    await Promise.resolve()
  })
  await flush()
  expect(r.calls).toEqual(['fetch report.pdf', 'open file:///cache/files/x/report.pdf report.pdf'])
  expect(r.view.queryByTestId('file-ring')).toBeNull()
})

test('a document already on the phone opens at once without a download', async () => {
  const r = rig(block('report.pdf', 'application/pdf'), {}, 'file:///cache/files/x/report.pdf')
  await flush()
  press(r.view.getByRole('button'))
  await flush()
  expect(r.calls).toEqual(['open file:///cache/files/x/report.pdf report.pdf'])
})

test('tapping the ring cancels the download', async () => {
  const r = rig(block('big.zip', 'application/zip'))
  await flush()
  press(r.view.getByRole('button'))
  await flush()
  press(r.view.getByRole('button'))
  await flush()
  expect(r.view.queryByTestId('file-ring')).toBeNull()
  expect(r.calls).toEqual(['fetch big.zip'])
})

test('a video downloads, then opens the full-screen player', async () => {
  const r = rig(block('clip.mp4', 'video/mp4'), {}, 'file:///cache/files/x/clip.mp4')
  await flush()
  expect(r.view.queryByTestId('full-player')).toBeNull()
  press(r.view.getByRole('button'))
  await flush()
  expect(r.view.getByTestId('player-video').getAttribute('data-uri')).toBe('file:///cache/files/x/clip.mp4')
  press(r.view.getByTestId('player-close'))
  await flush()
  expect(r.view.queryByTestId('full-player')).toBeNull()
})

test('audio shows a small player inside the bubble and a second tap hides it', async () => {
  const r = rig(block('voice.ogg', 'audio/ogg'), {}, 'file:///cache/files/x/voice.ogg')
  await flush()
  press(r.view.getByRole('button'))
  await flush()
  expect(r.view.getByTestId('audio-player')).toBeTruthy()
  expect(r.view.getByTestId('player-audio').getAttribute('data-uri')).toBe('file:///cache/files/x/voice.ogg')
  press(r.view.getByRole('button'))
  await flush()
  expect(r.view.queryByTestId('audio-player')).toBeNull()
})

for (const [action, call] of [
  ['save', 'save file:///cache/files/x/report.pdf'],
  ['share', 'share file:///cache/files/x/report.pdf'],
  ['open', 'open file:///cache/files/x/report.pdf report.pdf'],
] as const) {
  test(`a long press offers the menu and ${action} runs on the cached file`, async () => {
    const r = rig(block('report.pdf', 'application/pdf'), {}, 'file:///cache/files/x/report.pdf')
    await flush()
    expect(r.view.queryByTestId('file-menu')).toBeNull()
    const longPress = handlerOf(r.view.getByRole('button'), 'onLongPress')
    act(() => {
      longPress()
    })
    await flush()
    expect(r.view.getByTestId('file-menu-open')).toBeTruthy()
    expect(r.view.getByTestId('file-menu-save')).toBeTruthy()
    expect(r.view.getByTestId('file-menu-share')).toBeTruthy()
    press(r.view.getByTestId(`file-menu-${action}`))
    await flush()
    expect(r.calls).toEqual([call])
    expect(r.toasts).toEqual(action === 'save' ? [en['files.saved']] : [])
  })
}

test('a failing download warns with a toast and leaves the file tappable again', async () => {
  const r = rig(block('report.pdf', 'application/pdf'), { fetch: () => Promise.reject(new Error('gone')) })
  await flush()
  press(r.view.getByRole('button'))
  await flush()
  expect(r.toasts).toEqual([en['files.failed']])
  expect(r.view.queryByTestId('file-ring')).toBeNull()
})

test('without local files a video falls back to the browser element and a document to the plain link', async () => {
  setUiLocale('en')
  const mount = (item: Block) =>
    renderUi(
      sessionWrap(
        <BubbleContext.Provider value={{ own: false, locale: 'en', id: holder.id }}>
          <BlockView block={item} message={holder} />
        </BubbleContext.Provider>,
      ).element,
    )
  const video = mount(block('clip.mp4', 'video/mp4'))
  await flush()
  expect(video.container.querySelector('video')?.getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
  expect(video.container.querySelector('video')?.style.filter).toContain('blur')
  expect(video.container.querySelector('video')?.hasAttribute('controls')).toBe(false)
  act(() => {
    fireEvent.click(video.getByRole('button', { name: en['files.play'] }))
  })
  expect(video.container.querySelector('video')?.style.filter).toBe('')
  expect(video.container.querySelector('video')?.hasAttribute('controls')).toBe(true)
  expect(video.queryByRole('button', { name: en['files.play'] })).toBeNull()
  const audio = mount(block('voice.ogg', 'audio/ogg'))
  await flush()
  expect(audio.container.querySelector('audio')?.getAttribute('src')).toBe(`http://127.0.0.1/api/files/${ulid(52)}`)
  const doc = mount(block('a.pdf', 'application/pdf'))
  expect(doc.getAllByRole('link').length).toBeGreaterThan(0)
})
