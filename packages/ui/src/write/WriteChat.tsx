import { useMemo } from 'react'
import { canRunInTerminal } from '@scherff/client'
import { ChatView } from '../chat/ChatView'
import type { ChatHooks } from '../chat/hooks'
import { Composer } from './Composer'
import { useComposerControl, useRunLine, WriteProvider } from './context'
import { useViewing } from '../viewer/Viewing'
import { Dropzone, DropBlockContext } from './Dropzone'
import { SendDialog } from './SendDialog'
import { HeaderActions } from '../control/HeaderActions'
import { MenuProvider } from '../list/Menu'
import { useAppState } from '../session'
import { TerminalButton } from '../terminal/TerminalButton'
import { Uploading } from './Uploading'

function Wired({ tag }: { tag: string }): React.JSX.Element {
  const composer = useComposerControl()
  const viewing = useViewing(tag)
  const live = useAppState((state) => state.dashboard?.sessions.some((entry) => entry.conversationId === tag) === true)
  const runLine = useRunLine()
  const runnable = useAppState((state) => canRunInTerminal(state, tag))
  const run = useMemo(() => (runnable ? (line: string) => void runLine(line) : undefined), [runnable, runLine])
  const hooks = useMemo<Partial<ChatHooks>>(() => ({ reply: composer.reply, edit: composer.edit, run, ...viewing.hooks }), [composer, run, viewing.hooks])
  return (
    <DropBlockContext.Provider value={viewing.blocked}>
      <MenuProvider>
        <Dropzone>
          <ChatView
            tag={tag}
            hooks={hooks}
            pills={<Uploading />}
            footer={<Composer tag={tag} />}
            actions={live ? <HeaderActions id={tag} /> : undefined}
            icons={<TerminalButton id={tag} />}
          />
          <SendDialog />
        </Dropzone>
      </MenuProvider>
      {viewing.layer}
    </DropBlockContext.Provider>
  )
}

export function WriteChat({ tag }: { tag: string }): React.JSX.Element {
  return (
    <WriteProvider tag={tag}>
      <Wired tag={tag} />
    </WriteProvider>
  )
}
