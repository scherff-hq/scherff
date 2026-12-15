import { expect, test } from 'bun:test'
import { motion } from '../src/theme/motion'

test('named animations carry the durations the old panel uses', () => {
  expect(motion.animations.messageEnter).toMatchObject({ keyframes: 'msg-in', duration: 200 })
  expect(motion.animations.menuPop).toMatchObject({ keyframes: 'pop', duration: 200 })
  expect(motion.animations.messageFlash).toMatchObject({ keyframes: 'flash-msg', duration: 1200 })
  expect(motion.animations.keyFlash).toMatchObject({ keyframes: 'kb-flash', duration: 350 })
  expect(motion.animations.statusPulse).toMatchObject({ keyframes: 'pulse', duration: 1600, iterations: 'infinite' })
  expect(motion.animations.skeletonSweep).toMatchObject({ keyframes: 'sk-sweep', duration: 1400, iterations: 'infinite' })
  expect(motion.animations.spinner).toMatchObject({ keyframes: 'sd-spin', duration: 800, iterations: 'infinite' })
  expect(motion.loaderDelay).toBe(150)
})

test('named transitions carry the durations and curves of the old panel', () => {
  const { transitions } = motion
  expect(transitions.control.map((entry) => entry.property)).toEqual(['background-color', 'color', 'border-color', 'opacity', 'transform'])
  for (const entry of transitions.control) expect(entry.duration).toBe(140)
  expect(transitions.control.find((entry) => entry.property === 'transform')?.easing).toBe(motion.easeCss)
  expect(transitions.control.find((entry) => entry.property === 'opacity')?.easing).toBe('ease')
  expect(transitions.rowHover).toEqual([{ property: 'background', duration: 140, easing: 'ease' }])
  expect(transitions.chevron).toEqual([{ property: 'transform', duration: 200, easing: motion.easeCss }])
  expect(transitions.switchKnob).toEqual(transitions.chevron)
  expect(transitions.queueDot.map((entry) => entry.property)).toEqual(['opacity', 'transform'])
  expect(transitions.resizerHandle).toEqual([{ property: 'opacity', duration: 140, easing: 'ease' }])
  expect(transitions.busyButton).toEqual([{ property: 'color', duration: 0, easing: 'linear', delay: motion.loaderDelay }])
  expect(motion.pressScale).toBe(0.97)
})

test('reduced motion collapses every animation and keeps the loader delay and the skeleton still', () => {
  expect(motion.reducedMotion.duration).toBe(0.01)
  expect(motion.reducedMotion.delay).toBe(0)
  expect(motion.reducedMotion.iterations).toBe(1)
  expect(motion.reducedMotion.loaderDelay).toBe(motion.loaderDelay)
  expect(motion.reducedMotion.skeletonSweep).toBe('none')
  expect(motion.reducedMotion.smoothScroll).toBe(false)
  expect(motion.smoothScroll).toBe('smooth')
})
