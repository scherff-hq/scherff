import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentRef } from 'react'
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import { compact, useLayout } from '../layout'
import { AskProvider } from '../list/Ask'
import { fade, hoveredOf, slopFor } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { sheetStyles } from '../ui/sheet'
import { Txt } from '../ui/Txt'
import { useControl } from './context'
import { Dashboard } from './Dashboard'
import { Dialogs } from '../flows/Dialogs'
import { LoginDialog } from '../flows/LoginModal'
import { Wizard } from '../flows/Wizard'
import { framePadding } from '../ui/edges'
import { useSafeInsets } from '../ui/safe'
import { useBack } from '../ui/useBack'
import { VIEW_TITLES } from './views'
import type { View as Screen } from './views'
import { RevealContext } from './reveal'

const NARROW_MAX = 760

interface Focusable {
  focus?: () => void
}

export function Close({ onPress }: { onPress: () => void }): React.JSX.Element {
  const label = ui('control.close')
  return (
    <Pressable
      testID="santral-close"
      role="button"
      aria-label={label}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={slopFor(40)}
      style={(state) => [santralStyles.close, hoveredOf(state) && { backgroundColor: tokens.color.hover }, fade('background-color', motion.fast, 'ease')]}
    >
      {(state) => <Icon color={hoveredOf(state) ? tokens.color.text : tokens.color.dim} name="close" size={22} width={1.7} />}
    </Pressable>
  )
}

function Back({ onPress }: { onPress: () => void }): React.JSX.Element {
  const label = ui('control.back')
  return (
    <Pressable
      testID="santral-back"
      role="button"
      aria-label={label}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={slopFor(40)}
      style={(state) => [santralStyles.close, hoveredOf(state) && { backgroundColor: tokens.color.hover }, fade('background-color', motion.fast, 'ease')]}
    >
      {(state) => <Icon color={hoveredOf(state) ? tokens.color.text : tokens.color.dim} name="left" size={22} width={1.7} />}
    </Pressable>
  )
}

function Head({ view, toCards }: { view: Screen; toCards: () => void }): React.JSX.Element {
  const { closeSantral } = useControl()
  return (
    <View testID="santral-head" style={santralStyles.head}>
      {view === 'cards' ? null : <Back onPress={toCards} />}
      <Txt role="heading" aria-level={2} testID="santral-title" style={[santralStyles.title, santralStyles.titleGrow]}>
        {ui(view === 'cards' ? 'control.title' : VIEW_TITLES[view])}
      </Txt>
      <Close
        onPress={() => {
          closeSantral(true)
        }}
      />
    </View>
  )
}

export function useSheetClose(
  closeSantral: (refocus?: boolean) => void,
  modal: React.RefObject<ComponentRef<typeof View> | null>,
  leave: (refocus?: boolean) => void = closeSantral,
): { backdropClose: object; keys: object } {
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined
    const onKey = (event: KeyboardEvent): void => {
      const layer = modal.current as unknown as Element | null
      if (event.key === 'Escape' && event.target === document.body && layer?.querySelector('[role=dialog]') === null) leave(true)
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
    }
  }, [leave, modal])
  return useMemo(() => {
    if (Platform.OS !== 'web')
      return {
        backdropClose: {
          onPress: () => {
            closeSantral(true)
          },
        },
        keys: {},
      }
    return {
      backdropClose: {
        onMouseDown: () => {
          closeSantral(true)
        },
      },
      keys: {
        onKeyDown: (event: { key: string; target: unknown }) => {
          if (event.key !== 'Escape') return
          const inner = (event.target as Element).closest('[role=dialog]')
          if (inner === (modal.current as unknown as Element)) leave(true)
        },
      },
    }
  }, [closeSantral, leave, modal])
}

function Sheet(): React.JSX.Element {
  const { closeSantral, start } = useControl()
  const narrow = compact(useLayout(), NARROW_MAX)
  const safe = useSafeInsets()
  const modal = useRef<ComponentRef<typeof View>>(null)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  useEffect(() => {
    ;(modal.current as unknown as Focusable | null)?.focus?.()
  }, [])
  const reveal = useCallback((node: ComponentRef<typeof View> | null) => {
    const el = node as unknown as { scrollIntoView?: (options: { block: string }) => void } | null
    if (el?.scrollIntoView !== undefined) el.scrollIntoView({ block: 'nearest' })
    else scroll.current?.scrollToEnd({ animated: true })
  }, [])
  const [view, setView] = useState<Screen>(start)
  const toCards = useCallback(() => {
    setView('cards')
  }, [])
  const leave = useCallback(() => {
    if (view === 'cards') closeSantral(true)
    else toCards()
  }, [view, closeSantral, toCards])
  const { backdropClose, keys } = useSheetClose(closeSantral, modal, leave)
  useBack(true, leave)
  return (
    <View
      ref={modal}
      testID="santral"
      role="dialog"
      tabIndex={-1}
      {...keys}
      style={[sheet.layer, narrow && sheet.layerNarrow, narrow && { ...framePadding(safe), paddingBottom: safe.bottom }]}
    >
      <Pressable testID="santral-backdrop" aria-hidden {...backdropClose} style={sheet.backdrop} />
      <View testID="sheet" style={[sheet.sheet, narrow && sheet.sheetNarrow]}>
        <ScrollView ref={scroll} stickyHeaderIndices={[0]} style={santralStyles.scroll} contentContainerStyle={santralStyles.content}>
          <Head view={view} toCards={toCards} />
          <RevealContext.Provider value={reveal}>
            <AskProvider>
              <Dashboard
                view={view}
                setView={setView}
                leave={() => {
                  closeSantral()
                }}
              />
              <Wizard />
            </AskProvider>
          </RevealContext.Provider>
        </ScrollView>
      </View>
      <Dialogs host="santral" />
      <LoginDialog />
    </View>
  )
}

export function Santral(): React.JSX.Element | null {
  const { open } = useControl()
  return open ? <Sheet /> : null
}

const sheet = sheetStyles(1000)

export const santralStyles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingBottom: 8 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    paddingRight: 8,
    paddingLeft: 8,
    gap: 4,
    backgroundColor: tokens.color.bg,
    zIndex: 3,
  },
  title: { fontWeight: '600', paddingLeft: 8 },
  titleGrow: { flex: 1, minWidth: 0 },
  close: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
})
