import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ComponentRef, ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Txt } from '../ui/Txt'
import { useUploadControl } from './context'
import { pickedOf } from './upload-control'

const DROP_HIDE_MS = 600

function carries(event: Event): boolean {
  return ((event as DragEvent).dataTransfer?.types ?? []).includes('Files')
}

export const DropBlockContext = createContext<() => boolean>(() => false)

export function Dropzone({ children }: { children: ReactNode }): React.JSX.Element {
  const blocked = useContext(DropBlockContext)
  const { schedule } = useSession()
  const upload = useUploadControl()
  const ref = useRef<ComponentRef<typeof View>>(null)
  const [on, setOn] = useState(false)
  useEffect(() => {
    const pane = ref.current as unknown as HTMLElement | null
    if (pane === null || typeof pane.addEventListener !== 'function') return undefined
    let hide: (() => void) | undefined
    const overlay = (next: boolean): void => {
      setOn(next)
      hide?.()
      hide = next
        ? schedule(() => {
            overlay(false)
          }, DROP_HIDE_MS)
        : undefined
    }
    const accepting = (): boolean => !blocked()
    const onEnter = (event: Event): void => {
      if (!carries(event) || !accepting()) return
      event.preventDefault()
      overlay(true)
    }
    const onLeave = (event: Event): void => {
      if (carries(event) && !pane.contains((event as DragEvent).relatedTarget as Node | null)) overlay(false)
    }
    const onDrop = (event: Event): void => {
      if (!carries(event)) return
      event.preventDefault()
      overlay(false)
      if (accepting()) upload.open(Array.from((event as DragEvent).dataTransfer?.files ?? []).map(pickedOf))
    }
    const events: [string, (event: Event) => void][] = [
      ['dragenter', onEnter],
      ['dragover', onEnter],
      ['dragleave', onLeave],
      ['drop', onDrop],
    ]
    for (const [name, handler] of events) pane.addEventListener(name, handler)
    return () => {
      hide?.()
      for (const [name, handler] of events) pane.removeEventListener(name, handler)
    }
  }, [schedule, upload, blocked])
  return (
    <View ref={ref} testID="dropzone" style={styles.pane}>
      {children}
      {on ? (
        <Animate name="dropFade" testID="drop" style={styles.drop}>
          <Txt style={styles.text}>{ui('upload.drop')}</Txt>
        </Animate>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  pane: { flex: 1, minHeight: 0, position: 'relative' },
  drop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 8,
    pointerEvents: 'none',
    padding: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.color.glass,
    borderRadius: 18,
    outlineWidth: 2,
    outlineStyle: 'dashed',
    outlineColor: tokens.color.accentL,
    outlineOffset: -14,
  } as never,
  text: { fontSize: 18, fontWeight: '600', lineHeight: 24 },
})
