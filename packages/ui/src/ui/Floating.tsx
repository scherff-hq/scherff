import { createContext, useCallback, useContext, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import type { ComponentRef, ReactNode, RefObject } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { Animate } from './Animate'
import { placeFloat } from './floating-place'
import type { FloatPlace, FloatRect } from './floating-place'
import { useSafeInsets } from './safe'
import { useBack } from './useBack'

type Anchor = RefObject<ComponentRef<typeof View> | null>

interface Float {
  owner: string
  id: string
  anchor: Anchor
  close: () => void
  content: ReactNode
}

type Change = (now: Float | undefined) => Float | undefined

const FloatContext = createContext<((change: Change) => void) | undefined>(undefined)

function rectOf(node: ComponentRef<typeof View> | null, found: (rect: FloatRect) => void): void {
  node?.measureInWindow((x, y, width, height) => {
    found({ x, y, width, height })
  })
}

function focusIn(node: unknown, selectors: string[]): void {
  const root = node as Element | null
  const target = selectors.map((selector) => root?.querySelector<HTMLElement>(selector)).find((found) => found != null)
  target?.focus()
}

function useKeys(anchor: Anchor, list: RefObject<ComponentRef<typeof View> | null>, close: () => void): void {
  const leave = useEffectEvent(close)
  useBack(true, close)
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined
    const opener = anchor.current as unknown as HTMLElement | null
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      leave()
    }
    document.addEventListener('keydown', onKey, true)
    focusIn(list.current, ['[data-on=true]', '[role=button]'])
    return () => {
      document.removeEventListener('keydown', onKey, true)
      opener?.focus()
    }
  }, [anchor, list])
  useEffect(
    () => () => {
      leave()
    },
    [],
  )
}

function Layer({ float }: { float: Float }): React.JSX.Element {
  const { id, anchor, close, content } = float
  const layer = useRef<ComponentRef<typeof View>>(null)
  const list = useRef<ComponentRef<typeof View>>(null)
  const insets = useSafeInsets()
  const [rects, setRects] = useState<{ row: FloatRect; host: FloatRect } | undefined>(undefined)
  const [wanted, setWanted] = useState<number | undefined>(undefined)
  const measure = useCallback(() => {
    rectOf(layer.current, (host) => {
      rectOf(anchor.current, (row) => {
        setRects({ row, host })
      })
    })
  }, [anchor])
  useKeys(anchor, list, close)
  const place: FloatPlace | undefined = rects === undefined || wanted === undefined ? undefined : placeFloat(rects.row, rects.host, wanted, insets)
  return (
    <View ref={layer} collapsable={false} onLayout={measure} style={styles.layer}>
      <Pressable testID="float-backdrop" aria-label={ui('chat.cancel')} tabIndex={-1} onPress={close} style={styles.backdrop} />
      <View ref={list} testID="float-list" style={[styles.box, { width: rects?.row.width }, place ?? styles.unplaced]}>
        <Animate name="menuPop" style={styles.pop}>
          <ScrollView
            testID={id}
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={(_width, height) => {
              setWanted(height)
            }}
          >
            {content}
          </ScrollView>
        </Animate>
      </View>
    </View>
  )
}

export function FloatHost({ children }: { children: ReactNode }): React.JSX.Element {
  const [float, setFloat] = useState<Float | undefined>(undefined)
  return (
    <FloatContext.Provider value={setFloat}>
      {children}
      {float === undefined ? null : <Layer key={float.owner} float={float} />}
    </FloatContext.Provider>
  )
}

export function Floating({ id, anchor, close, children }: Omit<Float, 'owner' | 'content'> & { children: ReactNode }): null {
  const owner = useId()
  const change = useContext(FloatContext)
  if (change === undefined) throw new Error('Floating needs a FloatHost')
  useEffect(() => {
    change(() => ({ owner, id, anchor, close, content: children }))
  })
  useEffect(
    () => () => {
      change((now) => (now?.owner === owner ? undefined : now))
    },
    [change, owner],
  )
  return null
}

const styles = StyleSheet.create({
  layer: { position: Platform.OS === 'web' ? ('fixed' as never) : 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 65 },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, cursor: 'auto' },
  box: { position: 'absolute' },
  unplaced: { opacity: 0 },
  pop: { flexShrink: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: tokens.color.menu, boxShadow: `0 6px 24px ${tokens.shadow.shadowStrong}` },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: 6 },
})
