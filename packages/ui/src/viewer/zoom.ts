export interface Size {
  w: number
  h: number
}

export interface Box extends Size {
  x: number
  y: number
}

export interface Pan {
  z: number
  tx: number
  ty: number
}

export interface Point {
  x: number
  y: number
}

export const MAX_ZOOM = 8
export const DOUBLE_ZOOM = 2

const WIDE_SCREEN = 761
const SIDE_MARGIN = 96
const TOP_MARGIN = 64
const BOTTOM_MARGIN = 16

export function fitBox(natural: Size, view: Size): Box {
  const side = view.w < WIDE_SCREEN ? 0 : SIDE_MARGIN
  const room = { w: view.w - side * 2, h: view.h - TOP_MARGIN - BOTTOM_MARGIN }
  const scale = Math.min(room.w / natural.w, room.h / natural.h, 1)
  const w = natural.w * scale
  const h = natural.h * scale
  return { x: (view.w - w) / 2, y: TOP_MARGIN + (room.h - h) / 2, w, h }
}

function clampAxis(offset: number, scaled: number, fitSize: number, fitStart: number, room: number): number {
  if (scaled <= room) return (fitSize - scaled) / 2
  return Math.min(-fitStart, Math.max(room - scaled - fitStart, offset))
}

export function clampPan(fit: Box, pan: Pan, view: Size): Pan {
  return {
    z: pan.z,
    tx: clampAxis(pan.tx, fit.w * pan.z, fit.w, fit.x, view.w),
    ty: clampAxis(pan.ty, fit.h * pan.z, fit.h, fit.y, view.h),
  }
}

export function zoomAt(fit: Box, pan: Pan, view: Size, at: Point, target: number): Pan {
  const z = Math.min(MAX_ZOOM, Math.max(1, target))
  const cx = (at.x - fit.x - pan.tx) / pan.z
  const cy = (at.y - fit.y - pan.ty) / pan.z
  return clampPan(fit, { z, tx: at.x - fit.x - cx * z, ty: at.y - fit.y - cy * z }, view)
}

export function transformOf(pan: Pan): string {
  return `translate(${String(pan.tx)}px, ${String(pan.ty)}px) scale(${String(pan.z)})`
}

export function flipTransform(from: Box, fit: Box): string {
  return `translate(${String(from.x - fit.x)}px, ${String(from.y - fit.y)}px) scale(${String(from.w / fit.w)}, ${String(from.h / fit.h)})`
}
