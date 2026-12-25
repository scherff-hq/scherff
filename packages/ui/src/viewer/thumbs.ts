import type { ImageLoadEvent } from 'react-native'
import type { Box, Size } from './zoom'

type Loaded = Partial<ImageLoadEvent['nativeEvent']> & { target?: unknown }

const naturals = new Map<string, Size>()

export function rememberNatural(fileId: string, size: Size): void {
  if (size.w > 0 && size.h > 0) naturals.set(fileId, size)
}

export function loadedSize(event: ImageLoadEvent): Size {
  const { source, target } = event.nativeEvent as Loaded
  if (source !== undefined) return { w: source.width, h: source.height }
  const { naturalWidth = 0, naturalHeight = 0 } = (target ?? {}) as Partial<HTMLImageElement>
  return { w: naturalWidth, h: naturalHeight }
}

export function naturalOf(fileId: string): Size | undefined {
  return naturals.get(fileId)
}

export function containIn(box: Box, natural: Size | undefined): Box {
  if (natural === undefined) return box
  const scale = Math.min(box.w / natural.w, box.h / natural.h)
  const w = natural.w * scale
  const h = natural.h * scale
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h }
}
