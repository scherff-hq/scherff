import { motion } from '../theme/motion'
import type { Animation, Frame } from '../theme/motion'

export type AnimationName = keyof typeof motion.animations

export type StyleBag = Record<string, unknown>

function length(value: number | string): string {
  return typeof value === 'number' ? `${String(value)}px` : value
}

function frameStyle(frame: Frame): StyleBag {
  const transform: string[] = []
  if (frame.translateX !== undefined) transform.push(`translateX(${length(frame.translateX)})`)
  if (frame.translateY !== undefined) transform.push(`translateY(${length(frame.translateY)})`)
  if (frame.scale !== undefined) transform.push(`scale(${String(frame.scale)})`)
  if (frame.rotate !== undefined) transform.push(`rotate(${frame.rotate})`)
  const style: StyleBag = {}
  if (frame.opacity !== undefined) style.opacity = frame.opacity
  if (transform.length > 0) style.transform = transform.join(' ')
  if (frame.filter !== undefined) style.filter = frame.filter
  if (frame.backgroundColor !== undefined) style.backgroundColor = frame.backgroundColor
  return style
}

export function animationOf(name: AnimationName): Animation {
  return motion.animations[name]
}

export function delayOf(name: AnimationName, reduced: boolean): number {
  if (!reduced) return animationOf(name).delay ?? 0
  return name === 'loaderReveal' ? motion.reducedMotion.loaderDelay : motion.reducedMotion.delay
}

export function durationOf(name: AnimationName, reduced: boolean): number {
  return reduced ? motion.reducedMotion.duration : animationOf(name).duration
}

export function iterationsOf(name: AnimationName, reduced: boolean): number | 'infinite' {
  return reduced ? motion.reducedMotion.iterations : (animationOf(name).iterations ?? 1)
}

export function isStill(name: AnimationName, reduced: boolean): boolean {
  return reduced && name === 'skeletonSweep'
}

export function webAnimation(name: AnimationName, reduced: boolean): StyleBag {
  const animation = animationOf(name)
  const frames = motion.keyframes[animation.keyframes] ?? {}
  const keyframes = Object.fromEntries(Object.entries(frames).map(([offset, frame]) => [offset, frameStyle(frame)]))
  const style: StyleBag = {
    animationKeyframes: keyframes,
    animationDuration: `${String(durationOf(name, reduced))}ms`,
    animationTimingFunction: animation.easing,
    animationDelay: `${String(delayOf(name, reduced))}ms`,
    animationIterationCount: iterationsOf(name, reduced),
    animationFillMode: animation.fill ?? (animation.keyframes === 'ld-in' ? 'forwards' : 'none'),
  }
  if (animation.keyframes === 'ld-in') style.opacity = 0
  if (animation.origin !== undefined) style.transformOrigin = animation.origin
  return style
}
