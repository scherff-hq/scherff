import { createContext, useContext, useEffect } from 'react'
import type { ReactNode } from 'react'
import { BackHandler, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { useLayout } from '../layout'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Icon } from '../ui/Icon'
import { useSafeBottom } from '../ui/safe'
import { Txt } from '../ui/Txt'
import type { MenuApi, MenuItem, MenuOptions } from './menuTypes'
import { useMenuState } from './menuState'
import type { Point } from './press'

interface Open {
  title: Shown | undefined
  items: MenuItem[]
  owner: string | undefined
  back: (() => void) | undefined
}

export const SHEET_ROW = 52
export const SHEET_MAX_SHARE = 0.88
export const SHEET_MAX_SHARE_LANDSCAPE = 0.96

const MenuContext = createContext<MenuApi | undefined>(undefined)

export function useMenu(): MenuApi {
  const api = useContext(MenuContext)
  if (api === undefined) throw new Error('useMenu needs a MenuProvider')
  return api
}

function Row({ item, close }: { item: MenuItem; close: () => void }): React.JSX.Element {
  const color = item.danger === true ? tokens.color.err : item.current === true ? tokens.color.accentL : tokens.color.text
  return (
    <Pressable
      testID="menu-item"
      role="menuitem"
      disabled={item.disabled === true}
      onPress={() => {
        if (item.keep !== true) close()
        item.run()
      }}
      style={({ pressed }) => [styles.row, { paddingLeft: 14 + (item.indent ?? 0) * 14, opacity: item.disabled === true ? 0.4 : 1 }, pressed && styles.pressed]}
    >
      <Txt style={{ color, fontSize: 15 }}>{item.label}</Txt>
    </Pressable>
  )
}

function Sheet({ open, close }: { open: Open; close: () => void }): React.JSX.Element {
  const inset = useSafeBottom()
  const share = useLayout().phoneLandscape ? SHEET_MAX_SHARE_LANDSCAPE : SHEET_MAX_SHARE
  const bottom = typeof inset === 'number' ? inset : 0
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      close()
      return true
    })
    return () => {
      subscription.remove()
    }
  }, [close])
  return (
    <View testID="menu" style={styles.layer}>
      <Pressable testID="menu-backdrop" aria-label={ui('chat.cancel')} onPress={close} style={styles.backdrop} />
      <Animate name="sheetUp" style={[styles.sheet, { maxHeight: `${String(share * 100)}%`, paddingBottom: 8 + bottom }]}>
        <View style={styles.grab} />
        <View style={styles.head}>
          {open.back === undefined ? null : (
            <Pressable testID="menu-back" aria-label={ui('chat.back')} onPress={open.back} hitSlop={8} style={styles.backButton}>
              <Icon name="left" size={20} color={tokens.color.accentL} />
            </Pressable>
          )}
          {open.title === undefined ? null : (
            <Txt testID="menu-title" numberOfLines={1} style={styles.title}>
              {open.title}
            </Txt>
          )}
        </View>
        <ScrollView>
          {open.items.map((item, at) => (
            <Row key={at} item={item} close={close} />
          ))}
        </ScrollView>
      </Animate>
    </View>
  )
}

const build = (_at: Point, title: Shown | undefined, items: MenuItem[], options?: MenuOptions): Open => ({
  title,
  items,
  owner: options?.owner,
  back: options?.back,
})

export function MenuProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const { open, close, api } = useMenuState(build)
  return (
    <MenuContext.Provider value={api}>
      <View style={styles.host}>
        {children}
        {open === undefined ? null : <Sheet open={open} close={close} />}
      </View>
    </MenuContext.Provider>
  )
}

const styles = StyleSheet.create({
  host: { flex: 1, minHeight: 0 },
  layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 40, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  sheet: {
    paddingHorizontal: 6,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: tokens.color.menu,
  },
  grab: { alignSelf: 'center', width: 36, height: 4, marginTop: 8, marginBottom: 4, borderRadius: 2, backgroundColor: tokens.color.rule },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingHorizontal: 8 },
  backButton: { width: 44, height: 44, marginLeft: -8, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: tokens.color.accentL, fontSize: 13 },
  row: { minHeight: SHEET_ROW, justifyContent: 'center', paddingRight: 14, borderRadius: 8 },
  pressed: { backgroundColor: tokens.color.hover },
})
