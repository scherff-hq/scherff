import { View } from 'react-native'
import { useControl } from './control/context'
import { OpenButton } from './control/OpenButton'
import { Bell } from './notifications/Bell'
import { List } from './list/List'
import { PaneGrid } from './panes/PaneGrid'

export function ListScreen({ onOpen = () => undefined }: { onOpen?: (tag: string) => void }): React.JSX.Element {
  const { flows } = useControl()
  return (
    <View testID="list-screen" style={{ flex: 1, minHeight: 0 }}>
      <List
        onMoveChat={flows.moveChat}
        onOpen={(tag) => {
          if (tag === 'new-session') flows.newSession()
          else onOpen(tag)
        }}
        lead={
          <>
            <Bell />
            <OpenButton />
          </>
        }
      />
    </View>
  )
}

export function ChatScreen(): React.JSX.Element {
  return (
    <View testID="chat-screen" style={{ flex: 1, minHeight: 0 }}>
      <PaneGrid />
    </View>
  )
}

export { TerminalSlot } from './terminal/TerminalSlot'
