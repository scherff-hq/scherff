import { Platform, StyleSheet, View } from 'react-native'
import type { ViewStyle } from 'react-native'
import { useState, useSyncExternalStore } from 'react'
import { useLayout } from '../layout'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { dockFits, useDock } from './dock'
import { TerminalDivider } from './TerminalDivider'

function useChrome(open: string | undefined, wide: boolean) {
  const { host, terminal } = useSession()
  const [expanded, setExpanded] = useState(false)
  const close = (): void => {
    setExpanded(false)
    terminal.close()
  }
  const popOut =
    open === undefined || host.popOut === undefined || !wide
      ? undefined
      : () => {
          if (host.popOut?.(open) === true) close()
        }
  const chrome = wide
    ? {
        expanded,
        onToggleExpand: () => {
          setExpanded((current) => !current)
        },
        ...(popOut === undefined ? {} : { onPopOut: popOut }),
      }
    : undefined
  return { expanded, chrome, close }
}

export function TerminalSlot(): React.JSX.Element {
  const { host, terminal } = useSession()
  const open = useSyncExternalStore(terminal.watch, terminal.current)
  const layout = useLayout()
  const dock = useDock(host.storage, layout.width)
  const desktopLike = host.platform === 'web' || host.platform === 'desktop'
  const wide = desktopLike && layout.mode === 'wide' && dockFits(layout.width)
  const { expanded, chrome, close } = useChrome(open, wide)
  const docked = wide && !expanded
  const Terminal = host.TerminalView
  const layer: ViewStyle[] = [docked ? styles.docked : styles.layer, ...(docked ? [{ width: dock.width }] : []), ...(open === undefined ? [styles.hidden] : [])]
  return (
    <View testID="term" role="dialog" style={layer}>
      {open === undefined ? null : <Terminal key={open} sessionId={open} onExit={close} {...(chrome === undefined ? {} : { chrome })} />}
      {docked && open !== undefined ? <TerminalDivider dock={dock} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  layer: {
    position: Platform.OS === 'web' ? ('fixed' as never) : 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 30,
    backgroundColor: '#000000',
  },
  docked: {
    position: 'relative',
    flexShrink: 0,
    backgroundColor: '#000000',
    borderLeftWidth: 1,
    borderLeftColor: tokens.color.line,
  },
  hidden: { display: 'none' },
})
