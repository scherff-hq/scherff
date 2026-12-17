import { expect, test } from 'bun:test'
import type { FetchOptions, LocalFiles } from '../../src/host'
import { createTransfers } from '../../src/media/transfers'
import { kindOf } from '../../src/media/kind'

function files(over: Partial<LocalFiles> = {}): LocalFiles {
  return {
    cached: () => Promise.resolve(undefined),
    fetch: () => Promise.resolve('file:///cache/a'),
    open: () => Promise.resolve(),
    share: () => Promise.resolve(),
    save: () => Promise.resolve(),
    Player: () => null,
    ...over,
  }
}

test('files are sorted into image, video, audio and other by their type', () => {
  expect(kindOf('image/gif')).toBe('image')
  expect(kindOf('video/mp4')).toBe('video')
  expect(kindOf('audio/ogg')).toBe('audio')
  expect(kindOf('application/pdf')).toBe('other')
  expect(kindOf('video/x-matroska')).toBe('other')
  expect(kindOf('audio/x-wav')).toBe('audio')
  expect(kindOf('image/svg+xml')).toBe('other')
})

test('a cached file is ready after the probe and is never fetched again', async () => {
  let fetched = 0
  const transfers = createTransfers(files({ cached: () => Promise.resolve('file:///c/1'), fetch: () => ((fetched += 1), Promise.resolve('x')) }))
  expect(transfers.get('a')).toEqual({ status: 'idle' })
  transfers.probe('a')
  await Promise.resolve()
  await Promise.resolve()
  expect(transfers.get('a')).toEqual({ status: 'ready', uri: 'file:///c/1' })
  expect(await transfers.start('a', 'a.pdf')).toBe('file:///c/1')
  expect(fetched).toBe(0)
})

test('a transfer reports progress, becomes ready and tells its listeners', async () => {
  let options: FetchOptions | undefined
  let finish: (uri: string) => void = () => undefined
  const transfers = createTransfers(
    files({
      fetch: (_id, _name, given) => {
        options = given
        return new Promise<string>((resolve) => {
          finish = resolve
        })
      },
    }),
  )
  let calls = 0
  const off = transfers.subscribe(() => {
    calls += 1
  })
  const running = transfers.start('a', 'a.mp4')
  expect(transfers.get('a')).toEqual({ status: 'loading', received: 0, total: 0 })
  options?.onProgress(10, 40)
  expect(transfers.get('a')).toEqual({ status: 'loading', received: 10, total: 40 })
  expect(transfers.start('a', 'a.mp4')).toBe(running)
  finish('file:///c/a.mp4')
  expect(await running).toBe('file:///c/a.mp4')
  expect(transfers.get('a')).toEqual({ status: 'ready', uri: 'file:///c/a.mp4' })
  expect(calls).toBe(3)
  off()
  transfers.cancel('a')
  expect(calls).toBe(3)
})

test('cancelling aborts the fetch, returns to idle and ignores a late result', async () => {
  let options: FetchOptions | undefined
  let finish: (uri: string) => void = () => undefined
  const transfers = createTransfers(
    files({
      fetch: (_id, _name, given) => {
        options = given
        return new Promise<string>((resolve) => {
          finish = resolve
        })
      },
    }),
  )
  const running = transfers.start('a', 'a.bin')
  transfers.cancel('a')
  expect(options?.signal.aborted).toBe(true)
  expect(transfers.get('a')).toEqual({ status: 'idle' })
  finish('file:///late')
  expect(await running).toBeUndefined()
  expect(transfers.get('a')).toEqual({ status: 'idle' })
})

test('a failed fetch goes back to idle and rejects so the caller can warn', async () => {
  const transfers = createTransfers(files({ fetch: () => Promise.reject(new Error('gone')) }))
  const message = await transfers.start('a', 'a.bin').then(
    () => 'resolved',
    (error: unknown) => (error instanceof Error ? error.message : 'other'),
  )
  expect(message).toBe('gone')
  expect(transfers.get('a')).toEqual({ status: 'idle' })
})
