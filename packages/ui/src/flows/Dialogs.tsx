import { useControl } from '../control/context'
import type { DialogHost } from '../control/context'
import { AddAccount } from './AddAccount'
import { AddMachine } from './AddMachine'
import { MoveChat } from './MoveChat'
import { NewSession } from './NewSession'
import { ResumeSession } from './ResumeSession'

export function Dialogs({ host }: { host: DialogHost }): React.JSX.Element | null {
  const { dialog, closeDialog } = useControl()
  if (dialog?.host !== host) return null
  if (dialog.kind === 'machine') return <AddMachine onClose={closeDialog} />
  if (dialog.kind === 'move') return <MoveChat conversationId={dialog.conversationId} onClose={closeDialog} />
  if (dialog.kind === 'account') return <AddAccount onClose={closeDialog} />
  return dialog.kind === 'new' ? <NewSession onClose={closeDialog} /> : <ResumeSession onClose={closeDialog} />
}

export function BodyDialogs(): React.JSX.Element {
  return <Dialogs host="body" />
}
