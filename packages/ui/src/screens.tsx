import { View } from 'react-native'
import { useAppState } from './session'
import { useControl } from './control/context'
import { OpenButton } from './control/OpenButton'
import { Bell } from './notifications/Bell'
import { List } from './list/List'
import { KeyboardFrame } from './chat/KeyboardFrame'
import { Empty } from './shell/Empty'
import { WriteChat } from './write/WriteChat'

export function ListScreen({ onOpen = () => undefined }: { onOpen?: (tag: string) => void }): React.JSX.Element {
  const { flows } = useControl()
  return (
    <View testID="list-screen" style={{ flex: 1, minHeight: 0 }}>
      <List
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
  const current = useAppState((state) => state.current)
  return (
    <View testID="chat-screen" style={{ flex: 1, minHeight: 0 }}>
      {current === undefined ? (
        <Empty />
      ) : (
        <KeyboardFrame>
          <WriteChat key={current} tag={current} />
        </KeyboardFrame>
      )}
    </View>
  )
}

export { TerminalSlot } from './terminal/TerminalSlot'
