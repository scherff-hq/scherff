import { useState } from 'react'
import type { ReactNode } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { CONVS, PINNED, PLUGIN, TREE } from './phone-data'
import type { Conv, Folder } from './phone-data'
import { tokens } from '../src/theme/tokens'
import { Avatar, Badge, Btn, Icon, IconBtn, T, c, useUi } from './phone-kit'
import type { Nav } from './phone-app'

const isFolder = (item: Folder | Conv): item is Folder => 'children' in item

function Row({ conv, depth, nav, reorder, pinned }: { conv: Conv; depth: number; nav: Nav; reorder: boolean; pinned?: boolean }) {
  const { fs } = useUi()
  const big = fs > 1.3
  return (
    <Btn
      onPress={() => nav.openChat(conv.id)}
      onLongPress={() => nav.push({ k: 'rowmenu', id: conv.id })}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 68,
        marginHorizontal: 6,
        paddingVertical: 7,
        paddingLeft: 10 + depth * 16,
        paddingRight: 10,
        borderRadius: 10,
        backgroundColor: reorder ? c.hover : undefined,
      }}
    >
      <Avatar initials={conv.initials} index={conv.color} live={conv.live} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T w="500" lines={big ? 2 : 1}>
          {conv.name}
        </T>
        {big ? (
          <T s={13} color={c.dim}>
            {conv.time}
          </T>
        ) : null}
        {conv.draft === undefined ? (
          <T s={14} color={c.dim} lines={big ? 2 : 1}>
            {conv.sub}
          </T>
        ) : (
          <T s={14} color={c.dim} lines={big ? 2 : 1}>
            <T s={14} color={c.err}>
              Draft:{' '}
            </T>
            {conv.draft}
          </T>
        )}
      </View>
      {reorder ? (
        <Icon name="drag" />
      ) : (
        <View style={{ alignItems: 'flex-end', gap: 4, minWidth: 44 }}>
          {big ? null : (
            <T s={12} color={c.dim}>
              {conv.time}
            </T>
          )}
          {conv.unread > 0 ? (
            <Badge n={conv.unread > 99 ? '99+' : conv.unread} />
          ) : pinned === true ? (
            <Icon name="pin" size={16} />
          ) : (
            <View style={{ height: 22 }} />
          )}
        </View>
      )}
    </Btn>
  )
}

function FolderRow({
  folder,
  depth,
  open,
  onToggle,
  nav,
  reorder,
}: {
  folder: Folder
  depth: number
  open: boolean
  onToggle: () => void
  nav: Nav
  reorder: boolean
}) {
  return (
    <Btn
      onPress={onToggle}
      onLongPress={() => nav.push({ k: 'foldermenu', id: folder.id })}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 52,
        marginHorizontal: 6,
        paddingLeft: 10 + depth * 16,
        paddingRight: 10,
        borderRadius: 10,
        backgroundColor: reorder ? c.hover : undefined,
      }}
    >
      <View style={{ transform: [{ rotate: open ? '0deg' : '-90deg' }] }}>
        <Icon name="chevron" />
      </View>
      <Icon name="folder" color={c.accentL} />
      <View style={{ flex: 1 }}>
        <T w="500" lines={1}>
          {folder.name}
        </T>
      </View>
      {reorder ? <Icon name="drag" /> : null}
      {folder.muted === true ? <Icon name="mute" size={18} /> : null}
      {folder.unread > 0 ? <Badge n={folder.unread} mute={folder.muted} /> : null}
      <Icon name="eye" size={20} />
    </Btn>
  )
}

export function ListScreen({ nav, reorder, setReorder }: { nav: Nav; reorder: boolean; setReorder: (value: boolean) => void }) {
  const { fs } = useUi()
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const [liveOnly, setLiveOnly] = useState(false)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const toggle = (id: string) => setClosed((now) => ({ ...now, [id]: now[id] !== true }))
  const walk = (items: (Folder | Conv)[], depth: number): ReactNode[] =>
    items.flatMap((item) => {
      if (isFolder(item)) {
        const open = closed[item.id] !== true
        const rows = [<FolderRow key={item.id} folder={item} depth={depth} open={open} onToggle={() => toggle(item.id)} nav={nav} reorder={reorder} />]
        return open ? [...rows, ...walk(item.children, depth + 1)] : rows
      }
      return q !== '' && !item.name.toLowerCase().includes(q) ? [] : [<Row key={item.id} conv={item} depth={depth} nav={nav} reorder={reorder} />]
    })
  const label = (text: string, pin?: boolean) => (
    <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 }}>
      {pin === true ? <Icon name="pin" size={14} color={c.accentL} /> : null}
      <T s={14} w="500" color={c.accentL}>
        {text}
      </T>
    </View>
  )
  return (
    <View style={{ flex: 1, backgroundColor: c.panel }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, paddingTop: 6 }}>
        <View>
          <IconBtn name="grid" label="Control" onPress={() => nav.push({ k: 'santral' })} />
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: -2 }}>
            <Badge n={1} />
          </View>
        </View>
        <View
          style={{
            flex: 1,
            minHeight: 42 * Math.min(fs, 1.3),
            borderRadius: 21,
            backgroundColor: c.search,
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 14,
            gap: 8,
            borderWidth: 2,
            borderColor: 'transparent',
          }}
        >
          <Icon name="search" size={20} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search"
            placeholderTextColor={c.dim}
            onFocus={() => nav.keyboard(true)}
            onBlur={() => nav.keyboard(false)}
            style={{ flex: 1, color: c.text, fontSize: 16 * fs, fontFamily: tokens.font.family, outlineStyle: 'none' } as never}
          />
        </View>
        <IconBtn name="folderPlus" label="New folder" onPress={() => nav.push({ k: 'newfolder' })} />
        <IconBtn name="plus" label="New session" onPress={() => nav.push({ k: 'new' })} />
      </View>
      <View
        style={{
          marginHorizontal: 12,
          marginVertical: 8,
          minHeight: 36 * Math.min(fs, 1.3),
          borderRadius: 18,
          backgroundColor: c.field,
          flexDirection: 'row',
          padding: 2,
        }}
      >
        {[
          ['All', false],
          ['Live', true],
        ].map(([text, value]) => (
          <Btn
            key={String(text)}
            onPress={() => setLiveOnly(value as boolean)}
            hover={c.hover2}
            style={{ flex: 1, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: liveOnly === value ? c.accent : undefined }}
          >
            <T s={14} w="500">
              {text as string}
            </T>
          </Btn>
        ))}
      </View>
      {reorder ? (
        <View
          style={{
            marginHorizontal: 12,
            marginBottom: 6,
            padding: 10,
            borderRadius: 12,
            backgroundColor: c.accentBg,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View style={{ flex: 1 }}>
            <T s={14}>Hold a row and drag to move it. Drop on a folder to put it inside.</T>
          </View>
          <Btn
            onPress={() => setReorder(false)}
            hover={c.hover2}
            style={{ minHeight: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: c.accent, justifyContent: 'center' }}
          >
            <T s={14} w="500">
              Done
            </T>
          </Btn>
        </View>
      ) : null}
      <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        {q === '' ? label('Pinned', true) : null}
        {q === '' ? PINNED.map((id) => <Row key={`p-${id}`} conv={CONVS[id] as Conv} depth={0} nav={nav} reorder={reorder} pinned />) : null}
        {walk(TREE, 0)}
        {walk([PLUGIN], 0)}
        {label('Ungrouped')}
      </ScrollView>
    </View>
  )
}
