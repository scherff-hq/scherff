import { ui } from '@scherff/client'
import { RoundButton } from '../list/RoundButton'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'

const HIT_SLOP = 40

export function TerminalButton({ id }: { id: string }): React.JSX.Element | null {
  const { terminal } = useSession()
  const shown = useAppState((state) => {
    const entry = state.dashboard?.sessions.find((item) => item.conversationId === id)
    return entry !== undefined && (entry.capabilities.terminal || entry.capabilities.activity === true)
  })
  useAppState((state) => state.locale)
  if (!shown) return null
  return (
    <RoundButton
      testID="head-terminal"
      label={ui('head.terminal')}
      name="term"
      onPress={() => {
        terminal.open(id)
      }}
      rest={tokens.color.dim}
      hot={tokens.color.text}
      hoverBackground={tokens.color.hover}
      slop={HIT_SLOP}
    />
  )
}
