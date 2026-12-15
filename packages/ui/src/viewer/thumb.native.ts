import type { Box } from './zoom'

interface Measurable {
  measureInWindow?: (done: (x: number, y: number, w: number, h: number) => void) => void
}

export function measureThumb(node: unknown, done: (box: Box | undefined) => void): void {
  const target = node as Measurable | null
  if (target?.measureInWindow === undefined) {
    done(undefined)
    return
  }
  target.measureInWindow((x, y, w, h) => {
    done(w > 0 && h > 0 ? { x, y, w, h } : undefined)
  })
}
