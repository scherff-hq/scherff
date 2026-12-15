import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentRef, ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { useKeyboard } from '../ui/keyboard'

export function KeyboardFrame({ children }: { children: ReactNode }): React.JSX.Element {
  const frame = useRef<ComponentRef<typeof View>>(null)
  const { top } = useKeyboard()
  const [overlap, setOverlap] = useState(0)
  const measure = useCallback(() => {
    if (top === undefined) return
    frame.current?.measureInWindow((_x, y, _width, height) => {
      setOverlap(Math.max(0, Math.round(y + height - top)))
    })
  }, [top])
  useEffect(measure, [measure])
  return (
    <View collapsable={false} onLayout={measure} ref={frame} style={styles.frame} testID="keyboard-frame">
      <View style={[styles.frame, { paddingBottom: top === undefined ? 0 : overlap }]} testID="keyboard-lift">
        {children}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({ frame: { flex: 1 } })
