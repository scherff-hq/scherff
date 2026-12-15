import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import { folderLive, listTree, mutedIn, rowPartsOf, tabOf, ui, unreadIn } from '@scherff/client'
import type { Collapsed, FolderActions, ListNode, State } from '@scherff/client'
import type { Conversation } from '@scherff/sdk/browser'
import type { Folder } from '@scherff/client/schemas'
import { useLayout } from '../layout'
import { useSession } from '../session'
import { useShell } from '../shell/Shell'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { Grip, useDrag, useDragScroll } from './Drag'
import { markStyle } from './dragTypes'
import { FolderRow, PluginRow } from './Folder'
import { ConversationRow } from './Row'
import { useMenu } from './Menu'
import { conversationMenu, folderMenu } from './MenuItems'
import type { MenuDeps } from './MenuItems'
import type { Point } from './press'
import { useDeferredStateVersion } from './useVersion'

const WIDE_FONT = 1.5

export interface TreeProps {
  query: string
  collapsed: Collapsed
  actions: FolderActions
  deps: MenuDeps
}

function Section({ id }: { id: 'pinned' | 'ungrouped' }): React.JSX.Element {
  if (id === 'pinned') {
    return (
      <View testID="sect-pinned" style={styles.sect}>
        <Icon name="pin" size={14} color={tokens.color.dim} />
        <Txt style={styles.sectText}>{ui('list.pinned')}</Txt>
      </View>
    )
  }
  return (
    <Grip item={{ kind: 'root', id: '' }} testID="sect-ungrouped">
      {({ mark }) => (
        <View style={[styles.sect, markStyle(mark)]}>
          <Txt style={styles.sectText}>{ui('list.ungrouped')}</Txt>
        </View>
      )}
    </Grip>
  )
}

interface Ctx {
  state: State
  rail: boolean
  lines: number
  narrow: boolean
  turned: string | undefined
  actions: FolderActions
  onToggleFolder: (folder: Folder) => void
  onToggleGroup: (plugin: string) => void
  onRowMenu: (id: string, at: Point) => void
  onFolderMenu: (folder: Folder, at: Point) => void
}

function rowEl(ctx: Ctx, conversation: Conversation): ReactNode {
  const parts = rowPartsOf(ctx.state, conversation, Date.now())
  return (
    <ConversationRow
      key={`c:${conversation.id}`}
      id={conversation.id}
      parts={parts}
      sig={JSON.stringify([conversation.id, parts])}
      rail={ctx.rail}
      lines={ctx.lines}
      narrow={ctx.narrow}
      onMenu={ctx.onRowMenu}
    />
  )
}

function folderBlock(ctx: Ctx, node: Extract<ListNode, { kind: 'folder' }>): ReactNode {
  const { state } = ctx
  const { folder, closed } = node
  const depth = node.level === 0 ? 0 : 1
  const isTurned = ctx.turned === folder.id
  const unread = unreadIn(state, folder.id)
  const muted = mutedIn(state, folder.id)
  const liveState = folderLive(state, folder.id)
  const sig = JSON.stringify([folder, depth, closed, isTurned, unread, muted, liveState])
  return (
    <View key={`fb:${folder.id}`}>
      <FolderRow
        sig={sig}
        folder={folder}
        depth={depth}
        collapsed={closed}
        turned={isTurned}
        unread={unread}
        muted={muted}
        live={liveState}
        rail={ctx.rail}
        lines={ctx.lines}
        narrow={ctx.narrow}
        actions={ctx.actions}
        onToggle={ctx.onToggleFolder}
        onMenu={ctx.onFolderMenu}
      />
      {closed || node.children.length === 0
        ? null
        : nested(
            node.children.flatMap((child) => nodeEls(ctx, child)),
            isTurned,
            ctx.rail ? 0 : depth * 16,
          )}
    </View>
  )
}

function pluginBlock(ctx: Ctx, node: Extract<ListNode, { kind: 'plugin' }>): ReactNode {
  const isTurned = ctx.turned === `plugin:${node.plugin}`
  return (
    <View key={`pb:${node.plugin}`}>
      <PluginRow
        plugin={node.plugin}
        collapsed={node.closed}
        turned={isTurned}
        unread={node.unread}
        rail={ctx.rail}
        lines={ctx.lines}
        onToggle={ctx.onToggleGroup}
      />
      {node.conversations.length === 0
        ? null
        : nested(
            node.conversations.map((item) => rowEl(ctx, item)),
            isTurned,
            0,
          )}
    </View>
  )
}

function nodeEls(ctx: Ctx, node: ListNode): ReactNode[] {
  if (node.kind === 'conversation') return [rowEl(ctx, node.conversation)]
  if (node.kind === 'folder') return [folderBlock(ctx, node)]
  if (node.kind === 'plugin') return [pluginBlock(ctx, node)]
  if (ctx.rail) return []
  if (node.kind === 'section') return [<Section key={`s:${node.id}`} id={node.id} />]
  return [
    <Txt key="none" testID="none" style={styles.none}>
      {ui(node.text)}
    </Txt>,
  ]
}

function useTreeHandlers(collapsed: Collapsed, deps: MenuDeps, version: number) {
  const { state } = deps
  const [turned, setTurned] = useState<string | undefined>(undefined)
  const toggled = useRef(version)
  useEffect(() => {
    if (toggled.current !== version) setTurned(undefined)
    toggled.current = version
  }, [version])
  const toggle = useCallback(
    (id: string) => {
      collapsed.toggle(tabOf(state), id)
      toggled.current = version
      setTurned(id)
    },
    [collapsed, state, version],
  )
  const onToggleFolder = useCallback(
    (folder: Folder) => {
      toggle(folder.id)
    },
    [toggle],
  )
  const onToggleGroup = useCallback(
    (plugin: string) => {
      toggle(`plugin:${plugin}`)
    },
    [toggle],
  )
  const onRowMenu = useCallback(
    (id: string, at: Point) => {
      const conversation = state.conversations.get(id)
      if (conversation !== undefined) conversationMenu(deps, conversation, at)
    },
    [state, deps],
  )
  const onFolderMenu = useCallback(
    (folder: Folder, at: Point) => {
      folderMenu(deps, folder, at)
    },
    [deps],
  )
  return { turned, onToggleFolder, onToggleGroup, onRowMenu, onFolderMenu }
}

export function Tree({ query, collapsed, actions, deps }: TreeProps): React.JSX.Element {
  const { state } = useSession()
  const menu = useMenu()
  const drag = useDrag()
  const { scrollRef, contentRef, props: scrollProps } = useDragScroll()
  const version = useDeferredStateVersion()
  const { rail } = useShell()
  const { fontScale, mode } = useLayout()
  const handlers = useTreeHandlers(collapsed, deps, version)
  const live = listTree(state, query, collapsed)
  const [frozen, setFrozen] = useState<typeof live | undefined>(undefined)
  if (drag.active && frozen === undefined) setFrozen(live)
  if (!drag.active && frozen !== undefined) setFrozen(undefined)
  const nodes = drag.active ? (frozen ?? live) : live
  const ctx: Ctx = { state, rail, lines: fontScale >= WIDE_FONT ? 2 : 1, narrow: mode === 'narrow', actions, ...handlers }
  return (
    <ScrollView
      ref={scrollRef}
      testID="tree"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      {...scrollProps}
      onScroll={(event) => {
        menu.close()
        scrollProps.onScroll?.(event)
      }}
    >
      <View ref={contentRef} collapsable={false}>
        {nodes.flatMap((node) => nodeEls(ctx, node))}
      </View>
    </ScrollView>
  )
}

function nested(kids: ReactNode[], turned: boolean, margin: number): ReactNode {
  const body = (
    <>
      <View style={styles.guide} />
      {kids}
    </>
  )
  if (turned) {
    return (
      <Animate name="nestedOpen" testID="nested" style={[styles.nested, { marginLeft: margin }]}>
        {body}
      </Animate>
    )
  }
  return (
    <View testID="nested" style={[styles.nested, { marginLeft: margin }]}>
      {body}
    </View>
  )
}

const styles = StyleSheet.create({
  content: { paddingBottom: 20 },
  sect: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 10, paddingHorizontal: 16, paddingBottom: 4 },
  sectText: { color: tokens.color.accentL, fontSize: 14, lineHeight: 18.375, fontWeight: '500' },
  none: { paddingVertical: 30, paddingHorizontal: 16, textAlign: 'center', color: tokens.color.dim, fontSize: 14 },
  nested: { position: 'relative' },
  guide: { position: 'absolute', left: 22, top: 0, bottom: 6, width: 1, backgroundColor: tokens.color.ruleSoft, pointerEvents: 'none' },
})
