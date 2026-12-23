import { KeyboardFrame } from '../chat/KeyboardFrame'
import { useAppState } from '../session'
import { Empty } from '../shell/Empty'
import { WriteChat } from '../write/WriteChat'

export function PaneGrid(): React.JSX.Element {
  const current = useAppState((state) => state.current)
  if (current === undefined) return <Empty />
  return (
    <KeyboardFrame>
      <WriteChat key={current} tag={current} />
    </KeyboardFrame>
  )
}
