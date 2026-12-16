import { fireEvent } from '@testing-library/react'
import type { Insets } from '../../src/ui/safe'
import { chatRig, CONV, flush, message, ulid } from '../chat/support'
import type { Message } from '@scherff/sdk/browser'
import { act } from 'react'

export { act, CONV, flush, ulid }

export type Rig = ReturnType<typeof chatRig>

export function picture(n: number, mime = 'image/png', extra: Partial<Message> = {}): Message {
  return message(n, ulid(CONV), { blocks: [{ type: 'file', fileId: ulid(100 + n), name: `p${String(n)}.png`, size: 10, mime }], ...extra })
}

export async function opened(history: Message[], insets?: Insets): Promise<Rig> {
  const rig = chatRig({ history: { 1: history }, ...(insets === undefined ? {} : { insets }) })
  await rig.open(CONV)
  return rig
}

const thumbs = (rig: Rig): HTMLElement[] =>
  rig.view
    .queryAllByTestId('file-image')
    .map((node) => node.firstElementChild as HTMLElement)
    .reverse()

export async function openAt(rig: Rig, at: number): Promise<void> {
  const nodes = thumbs(rig)
  const node = nodes[at]
  if (node === undefined) throw new Error('missing thumbnail')
  act(() => {
    fireEvent.click(node)
  })
  await flush()
}

export const viewer = (rig: Rig): HTMLElement | null => rig.view.queryByTestId('viewer')
export const surface = (rig: Rig): HTMLElement => rig.view.getByTestId('viewer-surface')
export const image = (rig: Rig): HTMLImageElement => rig.view.getByTestId('viewer-image') as HTMLImageElement

export function press(key: string): void {
  act(() => {
    fireEvent.keyDown(document, { key })
  })
}

export function click(node: Element): void {
  act(() => {
    fireEvent.click(node)
  })
}

export function wheel(target: Element, init: Record<string, unknown>): Event {
  const event = new window.Event('wheel', { bubbles: true, cancelable: true })
  Object.assign(event, { deltaMode: 0, deltaX: 0, clientX: 640, clientY: 400, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

export function pointer(type: string, target: Element, init: { pointerId?: number; pointerType?: string; clientX: number; clientY: number }): void {
  const win = window as unknown as { PointerEvent: new (type: string, init: object) => Event }
  act(() => {
    target.dispatchEvent(new win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, ...init }))
  })
}

export function tap(target: Element, x: number, y: number): void {
  pointer('pointerdown', target, { clientX: x, clientY: y })
  pointer('pointerup', target, { clientX: x, clientY: y })
}

export const zoomOf = (img: HTMLElement): number => Number(/scale\(([\d.]+)\)/.exec(img.style.transform)?.[1] ?? '0')

export const shiftOf = (img: HTMLElement): { x: number; y: number } => {
  const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(img.style.transform)
  return { x: Number(found?.[1]), y: Number(found?.[2]) }
}
