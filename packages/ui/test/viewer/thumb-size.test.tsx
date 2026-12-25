import { expect, test } from 'bun:test'
import { naturalOf } from '../../src/viewer/thumbs'
import { chatRig } from '../chat/support'
import { CONV, flush, picture, ulid } from './support'

class LoadedImage {
  naturalWidth = 1600
  naturalHeight = 900
  onload: ((event: { target: LoadedImage }) => void) | null = null
  set src(_: string) {
    queueMicrotask(() => this.onload?.({ target: this }))
  }
  decode(): Promise<void> {
    return Promise.resolve()
  }
}

test('a picture loaded in the browser remembers its real size', async () => {
  const rig = chatRig({ history: { 1: [picture(71)] } })
  const real = window.Image
  window.Image = LoadedImage as unknown as typeof window.Image
  try {
    await rig.open(CONV)
    await flush()
  } finally {
    window.Image = real
  }
  expect(naturalOf(ulid(171))).toEqual({ w: 1600, h: 900 })
})
