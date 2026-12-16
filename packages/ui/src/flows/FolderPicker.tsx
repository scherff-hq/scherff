import { useMemo, useState } from 'react'
import type { TextInputKeyPressEvent } from 'react-native'
import { ScrollView, StyleSheet, View } from 'react-native'
import { data as shown, kids, ui } from '@scherff/client'
import type { State } from '@scherff/client'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Dot, RowButton } from './Choice'
import { Field, Label } from './Dialog'

interface Entry {
  id: string
  path: string
}

function entriesOf(state: State): Entry[] {
  const out: Entry[] = []
  const walk = (parentId: string | null, trail: string[]): void => {
    for (const folder of kids(state, parentId).filter((item) => item.hidden !== true)) {
      const names = [...trail, folder.name]
      out.push({ id: folder.id, path: names.join(' / ') })
      walk(folder.id, names)
    }
  }
  walk(null, [])
  return out
}

interface PressLike {
  key?: string
  isComposing?: boolean
  preventDefault: () => void
}

export interface FolderPickerProps {
  id: string
  value: string | undefined
  onChange: (id: string | undefined) => void
}

interface FolderListProps {
  id: string
  rows: Entry[]
  value: string | undefined
  pick: (id: string | undefined) => void
}

function FolderList({ id, rows, value, pick }: FolderListProps): React.JSX.Element {
  return (
    <ScrollView testID={id} style={styles.scroll} contentContainerStyle={styles.list} nestedScrollEnabled>
      {rows.length === 0 ? (
        <Txt testID="nd-none" style={styles.none}>
          {ui('new.group_none')}
        </Txt>
      ) : (
        rows.map((entry) => (
          <RowButton
            key={entry.id}
            testID="folder-choice"
            extra={{ id: entry.id }}
            on={entry.id === value}
            onPress={() => {
              pick(value === entry.id ? undefined : entry.id)
            }}
          >
            <Dot on={entry.id === value} />
            <Txt numberOfLines={1} style={styles.text}>
              {shown(entry.path)}
            </Txt>
          </RowButton>
        ))
      )}
    </ScrollView>
  )
}

export function FolderPicker({ id, value, onChange }: FolderPickerProps): React.JSX.Element {
  const { state } = useSession()
  const all = useMemo(() => entriesOf(state), [state])
  const [query, setQuery] = useState('')
  const [browsing, setBrowsing] = useState(false)
  const matches = (): Entry[] => {
    const needle = query.trim().toLocaleLowerCase(state.locale)
    const found = all.filter((entry) => entry.path.toLocaleLowerCase(state.locale).includes(needle))
    const kept = all.find((entry) => entry.id === value)
    return kept === undefined || found.includes(kept) ? found : [kept, ...found]
  }
  const pick = (entryId: string | undefined): void => {
    onChange(entryId)
    setBrowsing(false)
    setQuery('')
  }
  const shownRows = browsing ? matches() : all.filter((entry) => entry.id === value)
  const listed = browsing || shownRows.length > 0
  const press = (raw: TextInputKeyPressEvent): void => {
    const event = raw as unknown as PressLike
    const first = matches()[0]
    const key = event.key ?? raw.nativeEvent.key
    const composing = event.isComposing === true || (raw.nativeEvent as { isComposing?: boolean }).isComposing === true
    if (key !== 'Enter' || composing || query.trim() === '' || first === undefined || value === first.id) return
    event.preventDefault()
    pick(first.id)
  }
  return (
    <View testID={`${id}-picker`} style={styles.group}>
      <Label>{shown(ui('new.group'))}</Label>
      <Field
        testID={`${id}-search`}
        inputMode="search"
        value={query}
        placeholder={ui('new.group_search')}
        onFocus={() => {
          setBrowsing(true)
        }}
        onChangeText={(text) => {
          setQuery(text)
          setBrowsing(true)
        }}
        onKeyPress={press}
      />
      {listed ? <FolderList id={id} rows={shownRows} value={value} pick={pick} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  group: { flexShrink: 0 },
  scroll: { maxHeight: 168, flexGrow: 0 },
  list: { flexDirection: 'column', gap: 2 },
  text: { minWidth: 0, flexShrink: 1 },
  none: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, paddingVertical: 9, paddingHorizontal: 10 },
})
