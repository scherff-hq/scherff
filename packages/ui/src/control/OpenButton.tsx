import { useEffect, useRef } from 'react'
import type { ComponentRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { controlOf, controlUnread, summarize, ui } from '@scherff/client'
import { BarButton } from '../list/BarButton'
import { fade } from '../list/touch'
import { useAppState } from '../session'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { data } from '../ui/data'
import { useControl } from './context'

const DOT_SHOWN = new Set(['warn', 'critical'])

function QuotaDot({ level }: { level: string }): React.JSX.Element {
  const shown = DOT_SHOWN.has(level)
  const med = motion.transitions.queueDot[0]
  return (
    <View
      testID="qdot"
      {...data({ state: level })}
      style={[
        styles.dot,
        { backgroundColor: level === 'critical' ? tokens.color.err : tokens.color.warn, opacity: shown ? 1 : 0, transform: [{ scale: shown ? 1 : 0.4 }] },
        fade('opacity, transform', med?.duration ?? 0, med?.easing ?? 'ease'),
      ]}
    />
  )
}

export function OpenButton(): React.JSX.Element | null {
  const control = useControl()
  const ref = useRef<ComponentRef<typeof View>>(null)
  const hasControl = useAppState((state) => controlOf(state) !== undefined)
  const summary = useAppState((state) => {
    const found = summarize(state.dashboard)
    return `${found.level}:${String(found.max)}`
  })
  const unread = useAppState((state) => controlUnread(state))
  useAppState((state) => state.locale)
  const { registerOpener } = control
  useEffect(() => {
    registerOpener(() => {
      ;(ref.current as unknown as { focus?: () => void } | null)?.focus?.()
    })
    return () => {
      registerOpener(undefined)
    }
  }, [registerOpener])
  if (!hasControl) return <View testID="ctl-open" aria-hidden style={styles.hidden} />
  const [level = 'ok', max = '0'] = summary.split(':')
  const title = level === 'ok' ? ui('control.open') : ui('control.quota_title', { max: Math.round(Number(max)) })
  const count = control.open ? 0 : unread
  return (
    <BarButton buttonRef={ref} testID="ctl-open" badgeTestID="cbadge" title={title} icon="grid" active={control.open} count={count} onPress={control.toggle}>
      <QuotaDot level={level} />
    </BarButton>
  )
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  dot: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 10,
    height: 10,
    boxSizing: 'content-box',
    borderWidth: 2,
    borderColor: tokens.color.panel,
    borderRadius: 7,
    pointerEvents: 'none',
  },
})
