import { useEffect, useState } from 'react'
import { Animated, Easing, StyleSheet, View } from 'react-native'
import type { LayoutChangeEvent, ViewProps, ViewStyle } from 'react-native'
import { motion } from '../theme/motion'
import type { Frame } from '../theme/motion'
import { animationOf, delayOf, durationOf, isStill, iterationsOf } from './animation'
import type { AnimateProps } from './Animate'
import { useReducedMotion } from './useReducedMotion'

type Channel = 'opacity' | 'translateX' | 'translateY' | 'scale' | 'rotate'

const CHANNELS: readonly Channel[] = ['opacity', 'translateX', 'translateY', 'scale', 'rotate']
const REST: Record<Channel, number | string> = { opacity: 1, translateX: 0, translateY: 0, scale: 1, rotate: '0deg' }

function offsetOf(key: string): number {
  if (key === 'from') return 0
  if (key === 'to') return 1
  return Number.parseFloat(key) / 100
}

function sorted(keyframes: string, frames: Record<string, Frame>): [number, Frame][] {
  const list = Object.entries(frames)
    .map(([key, frame]): [number, Frame] => [offsetOf(key), frame])
    .sort((a, b) => a[0] - b[0])
  if (list[0]?.[0] !== 0) list.unshift([0, keyframes === 'ld-in' ? { opacity: 0 } : {}])
  if (list.at(-1)?.[0] !== 1) list.push([1, {}])
  return list
}

function valueOf(frame: Frame, channel: Channel, width: number): number | string {
  const value = frame[channel]
  if (value === undefined) return REST[channel]
  if (typeof value === 'string' && value.endsWith('%')) return (Number.parseFloat(value) / 100) * width
  return value
}

export function fillOf(style: ViewProps['style']): ViewStyle {
  const flat = StyleSheet.flatten(style) ?? {}
  const { flexDirection, alignItems, justifyContent, gap, rowGap, columnGap, flexWrap } = flat
  return { flexGrow: 1, flexShrink: 1, flexDirection, alignItems, justifyContent, gap, rowGap, columnGap, flexWrap }
}

export function Animate({ name, still: held = false, style, children, ...rest }: AnimateProps): React.JSX.Element {
  const reduced = useReducedMotion()
  const [progress] = useState(() => new Animated.Value(0))
  const [width, setWidth] = useState(0)
  const animation = animationOf(name)
  const frames = sorted(animation.keyframes, motion.keyframes[animation.keyframes] ?? {})
  const still = held || isStill(name, reduced)
  useEffect(() => {
    if (still) return undefined
    progress.setValue(0)
    const iterations = iterationsOf(name, reduced)
    const run = Animated.timing(progress, {
      toValue: 1,
      duration: durationOf(name, reduced),
      delay: delayOf(name, reduced),
      easing: animation.easing.startsWith('cubic') ? Easing.bezier(...motion.ease) : (value: number) => value,
      useNativeDriver: true,
    })
    const loop = iterations === 'infinite' ? Animated.loop(run) : run
    loop.start()
    return () => {
      loop.stop()
    }
  }, [name, reduced, still, progress, animation.easing])
  const inputRange = frames.map(([offset]) => offset)
  const used = CHANNELS.filter((channel) => frames.some(([, frame]) => frame[channel] !== undefined))
  const animated: Record<string, unknown> = {}
  const transform: Record<string, unknown>[] = []
  for (const channel of used) {
    const interpolation = progress.interpolate({ inputRange, outputRange: frames.map(([, frame]) => valueOf(frame, channel, width)) as number[] })
    if (channel === 'opacity') animated.opacity = interpolation
    else transform.push({ [channel]: interpolation })
  }
  if (transform.length > 0) animated.transform = transform
  const onLayout = (event: LayoutChangeEvent): void => {
    setWidth(event.nativeEvent.layout.width)
  }
  return (
    <View {...rest} onLayout={onLayout} style={style}>
      {still ? children : <Animated.View style={[fillOf(style), animated]}>{children}</Animated.View>}
    </View>
  )
}
