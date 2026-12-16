import { createContext } from 'react'

export interface Frame {
  y: number
  height: number
}

export interface Frames {
  get: (key: string) => Frame | undefined
  set: (key: string, frame: Frame) => void
  delete: (key: string) => void
}

export function createFrames(): Frames {
  const map = new Map<string, Frame>()
  return {
    get: (key) => map.get(key),
    set: (key, frame) => {
      map.set(key, frame)
    },
    delete: (key) => {
      map.delete(key)
    },
  }
}

export const FramesContext = createContext<Frames>(createFrames())

export function topEdge(frame: Frame, viewport: number, offset: number): number {
  return viewport - (frame.y + frame.height - offset)
}
