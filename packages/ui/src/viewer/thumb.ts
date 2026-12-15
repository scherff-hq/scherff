import type { Box } from './zoom'

interface Measurable {
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number }
}

export function measureThumb(node: unknown, done: (box: Box | undefined) => void): void {
  const rect = (node as Measurable | null)?.getBoundingClientRect?.()
  done(rect === undefined ? undefined : { x: rect.left, y: rect.top, w: rect.width, h: rect.height })
}
