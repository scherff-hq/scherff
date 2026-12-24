import { perform, serverAction, serverChatOf, ui } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { RoundButton } from './RoundButton'

export function StopAnswer({ tag }: { tag: string }): React.JSX.Element | null {
  const session = useSession()
  const answering = useAppState((state) => serverChatOf(state, tag)?.answering === true)
  useAppState((state) => state.locale)
  if (!answering) return null
  return (
    <RoundButton testID="composer-stop" label={ui('server.stop')} onPress={() => void perform(session, serverAction('stop', { conversationId: tag }))}>
      <Icon color={tokens.color.err} name="stop" size={20} />
    </RoundButton>
  )
}
