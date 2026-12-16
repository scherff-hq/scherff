import { expect, test } from 'bun:test'
import { motion } from '../../src/theme/motion'
import { webAnimation } from '../../src/ui/animation'
import type { AnimationName } from '../../src/ui/animation'

test('the spinner keyframes rotate a full turn as a css string', () => {
  expect(webAnimation('spinner', false).animationKeyframes).toEqual({ to: { transform: 'rotate(360deg)' } })
})

test('web keyframes carry only plain css values because react-native-web does not preprocess them', () => {
  for (const name of Object.keys(motion.animations) as AnimationName[]) {
    const keyframes = webAnimation(name, false).animationKeyframes as Record<string, Record<string, unknown>>
    for (const frame of Object.values(keyframes)) {
      for (const [property, value] of Object.entries(frame)) {
        expect(['string', 'number'].includes(typeof value), `${name} ${property}`).toBe(true)
      }
    }
  }
})
