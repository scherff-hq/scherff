import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { tabOf } from '@scherff/client'
import type { Ask } from '@scherff/client'
import { useLayout } from '../layout'
import { useSession } from '../session'
import { useShell } from '../shell/Shell'
import { framePadding } from '../ui/edges'
import { useSafeInsets } from '../ui/safe'
import { Alerts } from './Alerts'
import { AskProvider, useConfirm, useFolderActions } from './Ask'
import { useCollapsed } from './collapsedStore'
import { DragProvider } from './Drag'
import { arranger } from './drop'
import { MenuProvider, useMenu } from './Menu'
import { Header } from './Search'
import { Tree } from './Tree'

export interface ListProps {
  onOpen: (tag: string) => void
  ask?: Ask
  lead?: ReactNode
  onMoveChat?: (conversationId: string) => void
}

function Body({ onOpen, lead, onMoveChat }: Omit<ListProps, 'ask'>): React.JSX.Element {
  const { state, api, host, toast } = useSession()
  const confirm = useConfirm()
  const web = host.platform === 'web' || host.platform === 'desktop'
  const menu = useMenu()
  const actions = useFolderActions()
  const collapsed = useCollapsed()
  const { rail } = useShell()
  const narrow = useLayout().mode === 'narrow'
  const safe = useSafeInsets()
  const [query, setQuery] = useState('')
  const deps = useMemo(() => ({ state, api, actions }), [state, api, actions])
  const server = useMemo(() => ({ env: { state, api, toast }, menu, confirm, move: onMoveChat }), [state, api, toast, menu, confirm, onMoveChat])
  const menuDeps = useMemo(
    () => ({ state, menu, arrange: arranger(deps), actions, beside: web && !narrow, server }),
    [state, menu, deps, actions, web, narrow, server],
  )
  const needle = query.trim().toLocaleLowerCase(state.locale)
  return (
    <DragProvider
      deps={deps}
      isClosed={(folderId) => collapsed.has(tabOf(state), folderId)}
      open={(folderId) => {
        if (collapsed.has(tabOf(state), folderId)) collapsed.toggle(tabOf(state), folderId)
      }}
    >
      <View testID="list" style={[styles.list, narrow ? framePadding(safe) : undefined]}>
        <Alerts />
        <Header
          query={query}
          onQuery={setQuery}
          actions={actions}
          onNewSession={() => {
            onOpen('new-session')
          }}
          lead={lead}
          rail={rail}
        />
        <Tree query={needle} collapsed={collapsed} actions={actions} deps={menuDeps} />
      </View>
    </DragProvider>
  )
}

export function List({ onOpen, ask, lead, onMoveChat }: ListProps): React.JSX.Element {
  return (
    <AskProvider {...(ask === undefined ? {} : { ask })}>
      <MenuProvider>
        <Body onOpen={onOpen} lead={lead ?? null} {...(onMoveChat === undefined ? {} : { onMoveChat })} />
      </MenuProvider>
    </AskProvider>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, minHeight: 0 },
})
