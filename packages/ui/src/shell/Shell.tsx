import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { select, ui } from '@scherff/client'
import { useLayout } from '../layout'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Txt } from '../ui/Txt'
import { useBack } from '../ui/useBack'
import { ConnectionPill } from './ConnectionPill'
import { Favicon } from './Favicon'
import { Head } from './Head'
import { Resizer } from './Resizer'
import { sideWidth, useSidebar } from './sidebar'

export interface ShellState {
  wide: boolean
  rail: boolean
  resizing: boolean
  chatOpen: boolean
}

const ShellContext = createContext<ShellState>({ wide: true, rail: false, resizing: false, chatOpen: false })

export function useShell(): ShellState {
  return useContext(ShellContext)
}

export function Shell({ list, chat }: { list: ReactNode; chat: ReactNode }): React.JSX.Element {
  const layout = useLayout()
  const sidebar = useSidebar()
  const chatOpen = useAppState((state) => state.current !== undefined)
  const wide = layout.mode === 'wide'
  const { state } = useSession()
  useBack(!wide && chatOpen, () => {
    select(state, undefined)
  })
  const measured = sideWidth(sidebar.stored, layout.width)
  const side: ViewStyle = wide
    ? { width: measured.width, flexGrow: 0, flexShrink: 0, marginTop: 16, marginBottom: 16, marginLeft: 16, marginRight: 8, borderRadius: 24 }
    : { flex: 1, width: '100%', display: chatOpen ? 'none' : 'flex' }
  const view: ViewStyle = wide ? { flex: 1, minWidth: 0 } : { flex: 1, display: chatOpen ? 'flex' : 'none' }
  return (
    <ShellContext.Provider value={{ wide, rail: measured.rail, resizing: sidebar.resizing, chatOpen }}>
      <View testID="shell-root" style={styles.root}>
        <Head />
        <Favicon />
        <Txt role="heading" aria-level={1} testID="title" style={styles.title}>
          {ui('app.title')}
        </Txt>
        <View testID="shell" style={styles.shell}>
          <View testID="side" style={[styles.side, side]}>
            {list}
            {wide ? <Resizer sidebar={sidebar} /> : null}
          </View>
          <Animate name="panelSlideIn" still={wide || !chatOpen} testID="view" style={view}>
            {chat}
          </Animate>
        </View>
        <ConnectionPill />
      </View>
    </ShellContext.Provider>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, position: 'relative' },
  shell: { flex: 1, flexDirection: 'row', width: '100%' },
  side: { position: 'relative', backgroundColor: tokens.color.panel, flexDirection: 'column', overflow: 'hidden' },
  title: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' } as ViewStyle,
})
