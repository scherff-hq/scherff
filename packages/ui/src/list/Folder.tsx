import { memo } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { GestureResponderEvent } from 'react-native'
import { data, liveStateText, liveTapHint, pluginTitle, ui } from '@scherff/client'
import type { Folder } from '@scherff/client/schemas'
import type { FolderActions, FolderLiveState } from '@scherff/client'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { Grip } from './Drag'
import { markStyle } from './dragTypes'
import { Badge, Chev, Pinmark } from './parts'
import type { Point } from './press'
import { ROW_MIN, fade, growing, hoveredOf, slopFor, touchSlop } from './touch'

export interface FolderRowProps {
  sig: string
  folder: Folder
  depth: number
  collapsed: boolean
  turned: boolean
  unread: number
  muted: boolean
  live: FolderLiveState
  rail: boolean
  lines: number
  narrow: boolean
  actions: FolderActions
  onToggle: (folder: Folder) => void
  onMenu: (folder: Folder, at: Point) => void
}

const stop = (event: GestureResponderEvent, run: () => void): void => {
  event.stopPropagation()
  run()
}

function LiveButton({
  folderId,
  live,
  hoverable,
  hover,
  actions,
}: {
  folderId: string
  live: FolderLiveState
  hoverable: boolean
  hover: boolean
  actions: FolderActions
}): React.JSX.Element {
  const noted = live.explicit !== undefined || live.effective
  const state = `${live.effective ? 'live' : 'all'}${live.explicit === undefined ? '-inherited' : ''}`
  const hidden = !noted && hoverable && !hover
  return (
    <Pressable
      testID="flive"
      role="button"
      aria-label={liveTapHint(live)}
      hitSlop={touchSlop}
      onPress={(event) => {
        stop(event, () => void actions.cycleLive(folderId))
      }}
      style={[styles.flive, !noted && styles.plain, noted && live.effective && styles.liveOn, hidden && { opacity: 0, pointerEvents: 'none' }]}
    >
      <View testID={`flive-${state}`}>
        {noted ? (
          <Txt style={{ color: live.effective ? tokens.color.live : tokens.color.accentL, fontSize: 12, lineHeight: 16 }} numberOfLines={1}>
            {liveStateText(live)}
          </Txt>
        ) : (
          <Icon name="eye" size={16} color={tokens.color.dim} />
        )}
      </View>
    </Pressable>
  )
}

function Acts({ folder, actions }: { folder: Folder; actions: FolderActions }): React.JSX.Element {
  const button = (name: 'plus' | 'rename' | 'trash', label: string, run: () => void): React.JSX.Element => (
    <Pressable
      key={name}
      role="button"
      testID={`act-${name}`}
      aria-label={label}
      onPress={(event) => {
        stop(event, run)
      }}
      hitSlop={slopFor(26)}
      style={(state) => [styles.act, hoveredOf(state) && { backgroundColor: tokens.color.hover }]}
    >
      <Icon name={name} size={18} color={tokens.color.dim} />
    </Pressable>
  )
  return (
    <View testID="acts" style={styles.acts}>
      {button('plus', ui('folder.sub'), () => void actions.create(folder.id))}
      {button('rename', ui('folder.rename'), () => void actions.rename(folder))}
      {button('trash', ui('folder.remove'), () => void actions.remove(folder))}
    </View>
  )
}

function FolderTail(props: FolderRowProps & { hover: boolean; hoverable: boolean }): React.JSX.Element {
  const { folder, unread, muted, live, rail, actions, hover, hoverable } = props
  return (
    <>
      {muted ? <Pinmark color={tokens.color.dim} name="mute" /> : null}
      {unread > 0 ? <Badge count={unread} mute={muted} small selected={false} rail={rail} /> : null}
      {rail ? null : <LiveButton folderId={folder.id} live={live} hoverable={hoverable} hover={hover} actions={actions} />}
      {rail || !hoverable ? null : (
        <View style={hover ? undefined : styles.invisible}>
          <Acts folder={folder} actions={actions} />
        </View>
      )}
    </>
  )
}

function FolderHead({
  collapsed,
  turned,
  rail,
  lines,
  name,
}: {
  collapsed: boolean
  turned: boolean
  rail: boolean
  lines: number
  name: string
}): React.JSX.Element {
  return (
    <>
      {rail ? null : <Chev collapsed={collapsed} turned={turned} />}
      <View testID="fic" style={[styles.fic, rail && styles.ficRail]}>
        <Icon name="folder" size={rail ? 28 : 20} color={tokens.color.accentL} />
      </View>
      {rail ? null : (
        <View style={styles.mid}>
          <Txt testID="name" numberOfLines={lines} style={styles.name}>
            {data(name)}
          </Txt>
        </View>
      )}
    </>
  )
}

function FolderView(props: FolderRowProps): React.JSX.Element {
  const { folder, depth, collapsed, turned, rail, lines, narrow, onToggle, onMenu } = props
  return (
    <Grip
      item={{ kind: 'folder', id: folder.id }}
      testID={`folder-${folder.id}`}
      title={folder.name}
      onTap={() => {
        onToggle(folder)
      }}
      onMenu={(at) => {
        onMenu(folder, at)
      }}
    >
      {({ hover, hoverable, mark }) => (
        <View
          style={[
            styles.row,
            { marginLeft: rail ? 6 : 6 + depth * 16 },
            rail && styles.rail,
            narrow && styles.narrow,
            hover && styles.hover,
            markStyle(mark),
            fade('background-color', motion.transitions.rowHover[0]?.duration ?? 0, 'ease'),
          ]}
        >
          <FolderHead collapsed={collapsed} turned={turned} rail={rail} lines={lines} name={folder.name} />
          <FolderTail {...props} hover={hover} hoverable={hoverable} />
        </View>
      )}
    </Grip>
  )
}

export const FolderRow = memo(
  FolderView,
  (a, b) =>
    a.sig === b.sig &&
    a.rail === b.rail &&
    a.lines === b.lines &&
    a.narrow === b.narrow &&
    a.actions === b.actions &&
    a.onToggle === b.onToggle &&
    a.onMenu === b.onMenu,
)

export function PluginRow({
  plugin,
  collapsed,
  turned,
  unread,
  rail,
  lines,
  onToggle,
}: {
  plugin: string
  collapsed: boolean
  turned: boolean
  unread: number
  rail: boolean
  lines: number
  onToggle: (plugin: string) => void
}): React.JSX.Element {
  const title = pluginTitle(plugin)
  return (
    <Grip
      item={{ kind: 'folder', id: `plugin:${plugin}` }}
      testID={`plugin-${plugin}`}
      title={title}
      onTap={() => {
        onToggle(plugin)
      }}
    >
      {({ hover, mark }) => (
        <View style={[styles.row, { marginLeft: 6 }, rail && styles.rail, hover && styles.hover, markStyle(mark)]}>
          <FolderHead collapsed={collapsed} turned={turned} rail={rail} lines={lines} name={title} />
          {unread > 0 ? <Badge count={unread} mute={false} small selected={false} rail={rail} /> : null}
        </View>
      )}
    </Grip>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 8, padding: 8, borderRadius: 16, minHeight: ROW_MIN, position: 'relative' },
  rail: { justifyContent: 'center', marginTop: 0, marginBottom: 2, marginRight: 6, paddingHorizontal: 0, paddingVertical: 6 },
  narrow: { paddingVertical: 9 },
  hover: { backgroundColor: tokens.color.hover },
  fic: { width: 30, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  ficRail: { width: 40, height: 40 },
  mid: { flex: 1, minWidth: 0 },
  name: { fontWeight: '500', lineHeight: 21 },
  flive: {
    ...growing(24),
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    backgroundColor: tokens.color.accentBg,
  },
  liveOn: { backgroundColor: tokens.color.liveBg },
  plain: { width: 24, paddingHorizontal: 0, backgroundColor: 'transparent' },
  acts: { flexDirection: 'row', gap: 2, padding: 2, borderRadius: 14, backgroundColor: tokens.color.hover2 },
  act: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  invisible: { opacity: 0, pointerEvents: 'none' },
})
