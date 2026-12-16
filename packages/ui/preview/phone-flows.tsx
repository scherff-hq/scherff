import { useState } from 'react'
import type { ReactNode } from 'react'
import { TextInput, View } from 'react-native'
import { CONVS, PAST, TREE } from './phone-data'
import type { Folder } from './phone-data'
import { tokens } from '../src/theme/tokens'
import { Btn, Icon, T, c, useUi } from './phone-kit'
import type { Nav } from './phone-app'
import { Field, Ghost, MenuRow, Primary, Sheet } from './phone-sheet'

export function RowMenu({ id, nav, setReorder }: { id: string; nav: Nav; setReorder: (value: boolean) => void }) {
  const conv = CONVS[id]
  return (
    <Sheet title={conv?.name} onClose={nav.close}>
      <MenuRow label="Move" chevron onPress={() => nav.swap({ k: 'move', id })} />
      <MenuRow
        label="Pin"
        onPress={() => {
          nav.close()
          nav.toast('Pinned')
        }}
      />
      <MenuRow
        label="Reorder"
        onPress={() => {
          nav.close()
          setReorder(true)
        }}
      />
    </Sheet>
  )
}

export function FolderMenu({ id, nav, setReorder }: { id: string; nav: Nav; setReorder: (value: boolean) => void }) {
  const [mode, setMode] = useState('Inherit')
  const folder = [...TREE, ...TREE.flatMap((item) => item.children.filter((child): child is Folder => 'children' in child))].find((item) => item.id === id)
  const done = (text: string) => () => {
    nav.close()
    nav.toast(text)
  }
  return (
    <Sheet title={folder?.name ?? 'github'} onClose={nav.close}>
      <MenuRow label="Move" chevron onPress={() => nav.swap({ k: 'move', id })} />
      <MenuRow label="Up" disabled={id === 'work'} onPress={done('Moved up')} />
      <MenuRow label="Down" onPress={done('Moved down')} />
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingVertical: 6 }}>
        {['Live only', 'All', 'Inherit'].map((label) => (
          <Btn
            key={label}
            onPress={() => setMode(label)}
            hover={c.hover2}
            style={{
              flex: 1,
              minHeight: 44,
              borderRadius: 22,
              backgroundColor: mode === label ? c.accent : c.field,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 6,
            }}
          >
            <T s={14} w="500" lines={1}>
              {label}
            </T>
          </Btn>
        ))}
      </View>
      <MenuRow label="Subfolder" onPress={() => nav.swap({ k: 'newfolder' })} />
      <MenuRow label="Rename" onPress={() => nav.swap({ k: 'newfolder' })} />
      <MenuRow label="Mute" onPress={done('Muted')} />
      <MenuRow label="Hide" onPress={done('Hidden')} />
      <MenuRow
        label="Reorder"
        onPress={() => {
          nav.close()
          setReorder(true)
        }}
      />
      <MenuRow label="Delete" danger onPress={done('Deleted')} />
    </Sheet>
  )
}

export function MoveSheet({ id, nav }: { id: string; nav: Nav }) {
  const place = (name: string) => () => {
    nav.close()
    nav.toast(`Moved to ${name}`)
  }
  const rows = (items: Folder[], depth: number): ReactNode[] =>
    items.flatMap((folder) => [
      <View key={folder.id} style={{ paddingLeft: depth * 14 }}>
        <MenuRow label={folder.name} on={folder.id === 'f-web' && id === 'web'} onPress={place(folder.name)} />
      </View>,
      ...rows(
        folder.children.filter((child): child is Folder => 'children' in child),
        depth + 1,
      ),
    ])
  return (
    <Sheet title="Move to" onClose={nav.close} footer={<Ghost label="Back" onPress={() => nav.swap({ k: 'rowmenu', id })} />}>
      <MenuRow label="Ungrouped" onPress={place('Ungrouped')} />
      {rows(TREE, 0)}
    </Sheet>
  )
}

export function NewFolder({ nav }: { nav: Nav }) {
  const { fs, setKeyboard } = useUi()
  return (
    <Sheet
      title="New folder"
      onClose={nav.close}
      footer={
        <>
          <Ghost label="Cancel" onPress={nav.close} />
          <Primary
            label="Create"
            onPress={() => {
              nav.close()
              nav.toast('Folder created')
            }}
          />
        </>
      }
    >
      <View style={{ paddingHorizontal: 20, paddingVertical: 8 }}>
        <TextInput
          autoFocus
          onFocus={() => setKeyboard(true)}
          onBlur={() => setKeyboard(false)}
          placeholder="Name"
          placeholderTextColor={c.dim}
          style={
            {
              minHeight: 48,
              borderRadius: 12,
              backgroundColor: c.field,
              color: c.text,
              paddingHorizontal: 14,
              fontSize: 16 * fs,
              fontFamily: tokens.font.family,
              outlineStyle: 'none',
            } as never
          }
        />
      </View>
    </Sheet>
  )
}

export function Picker({ title, options, value, onPick, nav }: { title: string; options: string[]; value: string; onPick: (value: string) => void; nav: Nav }) {
  return (
    <Sheet title={title} onClose={nav.close}>
      {options.map((option) => (
        <MenuRow
          key={option}
          label={option}
          on={option === value}
          onPress={() => {
            onPick(option)
            nav.close()
          }}
        />
      ))}
    </Sheet>
  )
}

export function NewSession({ nav }: { nav: Nav }) {
  const { fs, setKeyboard } = useUi()
  const [machine, setMachine] = useState('mac')
  const [folder, setFolder] = useState('~/work/api')
  const [provider, setProvider] = useState('Claude')
  const [account, setAccount] = useState('main@x')
  const pick = (title: string, options: string[], value: string, set: (v: string) => void) => () =>
    nav.push({ k: 'picker', title, options, value, onPick: set })
  return (
    <Sheet
      title="New session"
      full
      onClose={nav.close}
      footer={
        <>
          <Ghost label="Cancel" onPress={nav.close} />
          <Primary
            label="Start"
            disabled={folder === ''}
            onPress={() => {
              nav.closeAll()
              nav.toast('Session started')
            }}
          />
        </>
      }
    >
      <Field label="Machine" value={machine} onPress={pick('Machine', ['mac', 'pi', 'old · offline'], machine, setMachine)} />
      <Field label="Folder" value={folder} onPress={pick('Folder', ['~/work/api', '~/work/web', '~/lab'], folder, setFolder)} />
      <Field label="Provider" value={provider} onPress={pick('Provider', ['Claude', 'Gemini', 'Codex'], provider, setProvider)} />
      <Field label="Account" value={account} onPress={pick('Account', ['main@x', 'work@x'], account, setAccount)} />
      <Field label="Group" value="Work / api" onPress={pick('Group', ['None', 'Work', 'Work / api', 'Work / web', 'Lab'], 'Work / api', () => undefined)} />
      <View style={{ paddingHorizontal: 20, paddingVertical: 6 }}>
        <T s={13} color={c.dim} style={{ textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>
          Name
        </T>
        <TextInput
          onFocus={() => setKeyboard(true)}
          onBlur={() => setKeyboard(false)}
          placeholder="Optional name"
          placeholderTextColor={c.dim}
          style={
            {
              minHeight: 48,
              borderRadius: 12,
              backgroundColor: c.field,
              color: c.text,
              paddingHorizontal: 14,
              fontSize: 16 * fs,
              fontFamily: tokens.font.family,
              outlineStyle: 'none',
            } as never
          }
        />
      </View>
    </Sheet>
  )
}

export function Resume({ nav }: { nav: Nav }) {
  const { fs, setKeyboard } = useUi()
  const [query, setQuery] = useState('')
  const rows = PAST.filter(([title, folder]) => `${title} ${folder}`.toLowerCase().includes(query.toLowerCase()))
  return (
    <Sheet title="Resume a session" full onClose={nav.close}>
      <View style={{ paddingHorizontal: 20, paddingVertical: 6 }}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          onFocus={() => setKeyboard(true)}
          onBlur={() => setKeyboard(false)}
          placeholder="Search"
          placeholderTextColor={c.dim}
          style={
            {
              minHeight: 48,
              borderRadius: 24,
              backgroundColor: c.search,
              color: c.text,
              paddingHorizontal: 18,
              fontSize: 16 * fs,
              fontFamily: tokens.font.family,
              outlineStyle: 'none',
            } as never
          }
        />
      </View>
      {rows.length === 0 ? (
        <View style={{ padding: 24 }}>
          <T color={c.dim}>No past sessions</T>
        </View>
      ) : (
        rows.map(([title, folder, when]) => (
          <Btn
            key={title}
            onPress={() => {
              nav.closeAll()
              nav.openChat('web')
              nav.toast('Resumed')
            }}
            style={{ minHeight: 60, paddingHorizontal: 20, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.swOff }} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T lines={1}>{title}</T>
              <T s={13} color={c.dim} lines={1}>
                {folder}
              </T>
            </View>
            <T s={13} color={c.dim}>
              {when}
            </T>
          </Btn>
        ))
      )}
    </Sheet>
  )
}

export function Login({ nav }: { nav: Nav }) {
  const { fs, setKeyboard } = useUi()
  const [busy, setBusy] = useState(false)
  return (
    <Sheet
      title="Sign in to Claude"
      onClose={nav.close}
      footer={
        <>
          <Ghost label="Cancel" onPress={nav.close} />
          <Primary
            label={busy ? 'Verifying…' : 'Verify'}
            disabled={busy}
            onPress={() => {
              setBusy(true)
              setTimeout(() => {
                nav.close()
                nav.toast('Signed in')
              }, 700)
            }}
          />
        </>
      }
    >
      <View style={{ paddingHorizontal: 20, gap: 12, paddingVertical: 8 }}>
        <T s={14} color={c.dim}>
          Open the link, sign in, then paste the code you get back.
        </T>
        <Btn
          onPress={() => nav.toast('Opened in browser')}
          hover={c.hover2}
          style={{ minHeight: 48, borderRadius: 12, backgroundColor: c.field, paddingHorizontal: 14, justifyContent: 'center' }}
        >
          <T color={c.accentL} w="500" lines={1}>
            https://claude.ai/oauth/authorize…
          </T>
        </Btn>
        <TextInput
          onFocus={() => setKeyboard(true)}
          onBlur={() => setKeyboard(false)}
          placeholder="Code"
          placeholderTextColor={c.dim}
          style={
            {
              minHeight: 48,
              borderRadius: 12,
              backgroundColor: c.field,
              color: c.text,
              paddingHorizontal: 14,
              fontSize: 16 * fs,
              fontFamily: tokens.font.family,
              outlineStyle: 'none',
            } as never
          }
        />
      </View>
    </Sheet>
  )
}

export function Upload({ nav }: { nav: Nav }) {
  const { fs, setKeyboard } = useUi()
  return (
    <Sheet
      title="Send 2 files"
      full
      onClose={nav.close}
      footer={
        <>
          <Ghost label="Cancel" onPress={nav.close} />
          <Primary
            label="Send"
            onPress={() => {
              nav.close()
              nav.toast('Sending…')
            }}
          />
        </>
      }
    >
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingVertical: 8 }}>
        <View style={{ flex: 1, height: 110, borderRadius: 10, backgroundColor: c.imgBg, overflow: 'hidden' }}>
          <div style={{ width: '100%', height: '100%', background: 'linear-gradient(135deg,#665fff,#ff516a)' }} />
        </View>
        <View style={{ flex: 1, height: 110, borderRadius: 10, backgroundColor: c.field, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 6 }}>
          <Icon name="file" size={32} />
          <T s={13} lines={1}>
            notes.pdf
          </T>
          <T s={12} color={c.dim}>
            88 KB
          </T>
        </View>
      </View>
      <View style={{ paddingHorizontal: 20, paddingVertical: 6 }}>
        <TextInput
          multiline
          onFocus={() => setKeyboard(true)}
          onBlur={() => setKeyboard(false)}
          placeholder="Caption"
          placeholderTextColor={c.dim}
          style={
            {
              minHeight: 72,
              borderRadius: 12,
              backgroundColor: c.field,
              color: c.text,
              padding: 12,
              fontSize: 16 * fs,
              fontFamily: tokens.font.family,
              outlineStyle: 'none',
            } as never
          }
        />
      </View>
    </Sheet>
  )
}

export function More({ nav }: { nav: Nav }) {
  return (
    <Sheet title="More" onClose={nav.close}>
      {['Clear context', 'Rewind', 'Interrupt', 'Show status'].map((label) => (
        <MenuRow
          key={label}
          label={label}
          onPress={() => {
            nav.close()
            nav.toast(label)
          }}
        />
      ))}
    </Sheet>
  )
}
