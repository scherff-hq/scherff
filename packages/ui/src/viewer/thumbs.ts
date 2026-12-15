import type { Box, Size } from './zoom'

const naturals = new Map<string, Size>()

export function rememberNatural(fileId: string, size: Size): void {
  if (size.w > 0 && size.h > 0) naturals.set(fileId, size)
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
