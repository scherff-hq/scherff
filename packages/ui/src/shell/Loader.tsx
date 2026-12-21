import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { StyleProp, ViewStyle } from 'react-native'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'

export const LOADER_DELAY_MS = motion.loaderDelay

export interface SpinnerProps {
  size?: number
  color?: string
  style?: StyleProp<ViewStyle>
}

export function Spinner({ size = 14, color = 'currentColor', style }: SpinnerProps): React.JSX.Element {
  const ring = { width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color, borderRightColor: 'transparent' }
  return (
    <Animate name="loaderReveal" testID="spinner" aria-hidden style={[styles.spinner, style]}>
      <Animate name="spinner" style={{ width: size, height: size }}>
        <View testID="spinner-ring" style={ring} />
      </Animate>
    </Animate>
  )
}

export function Reveal({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }): React.JSX.Element {
  return (
    <Animate name="loaderReveal" testID={testID} style={style}>
      {children}
    </Animate>
  )
}

export function useLate(on: boolean, schedule?: (run: () => void, ms: number) => () => void): boolean {
  const [late, setLate] = useState(false)
  if (!on && late) setLate(false)
  useEffect(() => {
    if (!on) return undefined
    const arm =
      schedule ??
      ((run: () => void, ms: number) => {
        const handle = setTimeout(run, ms)
        return () => {
          clearTimeout(handle)
        }
      })
    return arm(() => {
      setLate(true)
    }, LOADER_DELAY_MS)
  }, [on, schedule])
  return late
}

export interface Busy {
  busy: boolean
  run: <T>(work: () => Promise<T>) => Promise<T>
}

export function useBusy(): Busy {
  const [busy, setBusy] = useState(false)
  const live = useRef(true)
  useEffect(
    () => () => {
      live.current = false
    },
    [],
  )
  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    setBusy(true)
    try {
      return await work()
    } finally {
      if (live.current) setBusy(false)
    }
  }, [])
  return { busy, run }
}

export interface BusyButtonProps {
  busy: boolean
  onPress?: () => void
  children: ReactNode
  style?: StyleProp<ViewStyle>
  testID?: string
  label?: string
}

export function BusyButton({ busy, onPress, children, style, testID, label }: BusyButtonProps): React.JSX.Element {
  const late = useLate(busy)
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      disabled={busy}
      onPress={onPress}
      role="button"
      testID={testID}
      style={[style, busy && styles.disabled]}
    >
      <View style={[busy && late && styles.hidden]} testID={busy && late ? 'busy-label' : 'label'}>
        {children}
      </View>
      {busy ? <Spinner color={tokens.color.text} style={styles.center} /> : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  spinner: { alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.75, position: 'relative' },
  hidden: { opacity: 0 },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
})
