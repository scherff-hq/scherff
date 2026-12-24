import { useState } from 'react'
import { perform, serverAction, serverChatOf, ui } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { useTarget } from './Accounts'
import { Dialog, FootButton } from './Dialog'
import { MachineChoice, SessionFields, favoriteOf, launchOf, machineOptions } from './MachineFields'
import { useAccountModel } from './ModelChoice'
import { useSubmit } from './useSubmit'

export function MoveChat({ conversationId, onClose }: { conversationId: string; onClose: () => void }): React.JSX.Element {
  const session = useSession()
  const [machines] = useState(() => session.state.dashboard?.machines ?? [])
  const target = useTarget(machines, (machines.find((entry) => entry.online) ?? machines[0])?.id)
  const [fav, setFav] = useState<string | undefined>(undefined)
  const folder = favoriteOf(target, fav)
  const choice = useAccountModel(target)
  const model = choice.api === undefined ? undefined : choice.model
  const answering = useAppState((state) => serverChatOf(state, conversationId)?.answering === true)
  const blocked = answering || folder === '' || (choice.api !== undefined && model === undefined)
  const move = (): Promise<boolean> => perform(session, serverAction('move', { conversationId, ...launchOf(target, folder, model) }))
  const { busy, start } = useSubmit(move, blocked, onClose)
  return (
    <Dialog
      testID="movechat"
      title={ui('server.move')}
      onClose={onClose}
      focusLayer
      foot={
        <>
          <FootButton testID="movechat-cancel" label={ui('new.cancel')} onPress={onClose} />
          <FootButton testID="movechat-start" label={ui('server.move_start')} onPress={start} primary disabled={blocked} busy={busy} />
        </>
      }
    >
      {machines.length > 1 ? <MachineChoice target={target} options={machineOptions(machines)} setFav={setFav} /> : null}
      <SessionFields target={target} folder={folder} setFav={setFav} choice={choice} />
    </Dialog>
  )
}
