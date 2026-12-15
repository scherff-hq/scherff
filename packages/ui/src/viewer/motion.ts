import { motion } from '../theme/motion'
import { flipTransform } from './zoom'
import type { Box } from './zoom'

function reduced(): boolean {
  return typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function visible(box: Box): boolean {
  return box.w > 0 && box.h > 0 && box.y + box.h > 0 && box.y < window.innerHeight && box.x + box.w > 0 && box.x < window.innerWidth
}

export function growFrom(img: HTMLElement, from: Box | undefined, fit: Box, transform: string): void {
  if (reduced()) return
  const { duration, easing } = motion.viewerOpen
  if (from === undefined || !visible(from)) {
    img.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'ease', fill: 'backwards' })
    return
  }
  img.animate(
    [
      { transformOrigin: '0 0', transform: flipTransform(from, fit) },
      { transformOrigin: '0 0', transform },
    ],
    { duration, easing, fill: 'backwards' },
  )
}
