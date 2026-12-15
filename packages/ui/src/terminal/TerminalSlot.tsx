import { Platform, StyleSheet, View } from 'react-native'
import { useSyncExternalStore } from 'react'
import { useSession } from '../session'

export function TerminalSlot(): React.JSX.Element {
  const { host, terminal } = useSession()
  const open = useSyncExternalStore(terminal.watch, terminal.current)
  const Terminal = host.TerminalView
  return (
    <View testID="term" role="dialog" style={[styles.layer, open === undefined && styles.hidden]}>
      {open === undefined ? null : <Terminal key={open} sessionId={open} onExit={terminal.close} />}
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
  hidden: { display: 'none' },
})
