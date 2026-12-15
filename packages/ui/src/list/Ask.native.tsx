import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { createFolderActions, ui } from '@scherff/client'
import type { Ask, FolderActions, Shown } from '@scherff/client'
import { KeyboardFrame } from '../chat/KeyboardFrame'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { growing } from './touch'
import { Animate } from '../ui/Animate'
import { Txt } from '../ui/Txt'
import { useBack } from '../ui/useBack'

interface Request {
  text: Shown
  initial: string | undefined
  action: Shown
  field: boolean
  done: (value: string | null) => void
}

type Collect = (text: Shown, action: Shown, field: boolean, initial?: string) => Promise<string | null>

const AskContext = createContext<Collect | undefined>(undefined)

function Dialog({ request }: { request: Request }): React.JSX.Element {
  const [value, setValue] = useState(request.initial ?? '')
  useBack(true, () => {
    request.done(null)
  })
  return (
    <View testID="ask" style={styles.layer}>
      <KeyboardFrame>
        <View style={styles.fill}>
          <Pressable
            aria-label={ui('chat.cancel')}
            onPress={() => {
              request.done(null)
            }}
            style={styles.backdrop}
          />
          <Animate name="dialogFade" style={styles.card}>
            <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
              <Txt style={styles.text}>{request.text}</Txt>
              {request.field ? (
                <TextInput
                  testID="ask-input"
                  autoFocus
                  value={value}
                  onChangeText={setValue}
                  style={styles.input}
                  placeholderTextColor={tokens.color.dim}
                  onSubmitEditing={() => {
                    request.done(value)
                  }}
                />
              ) : null}
            </ScrollView>
            <View style={styles.buttons}>
              <Pressable
                testID="ask-cancel"
                onPress={() => {
                  request.done(null)
                }}
                style={styles.button}
              >
                <Txt style={styles.cancel}>{ui('chat.cancel')}</Txt>
              </Pressable>
              <Pressable
                testID="ask-ok"
                onPress={() => {
                  request.done(request.field ? value : '')
                }}
                style={styles.button}
              >
                <Txt style={styles.ok}>{request.action}</Txt>
              </Pressable>
            </View>
          </Animate>
        </View>
      </KeyboardFrame>
    </View>
  )
}

export function AskProvider({ children }: { ask?: Ask; children: ReactNode }): React.JSX.Element {
  const [request, setRequest] = useState<Request | undefined>(undefined)
  const collect = useCallback<Collect>(
    (text, action, field, initial) =>
      new Promise((resolve) => {
        setRequest({
          text,
          initial,
          action,
          field,
          done: (value) => {
            setRequest(undefined)
            resolve(value)
          },
        })
      }),
    [],
  )
  return (
    <AskContext.Provider value={collect}>
      <View style={styles.host}>
        {children}
        {request === undefined ? null : <Dialog request={request} />}
      </View>
    </AskContext.Provider>
  )
}

export function useConfirm(): (text: Shown, action: Shown) => Promise<boolean> {
  const collect = useContext(AskContext)
  return useCallback(
    async (text, action) => {
      if (collect === undefined) throw new Error('useConfirm needs an AskProvider')
      return (await collect(text, action, false)) !== null
    },
    [collect],
  )
}

export function useFolderActions(): FolderActions {
  const { state, api, toast } = useSession()
  const collect = useContext(AskContext)
  return useMemo(() => {
    if (collect === undefined) throw new Error('useFolderActions needs an AskProvider')
    const answered = (prompt: string | null, confirm: boolean): FolderActions =>
      createFolderActions(state, api, { prompt: () => prompt, confirm: () => confirm }, toast)
    const base = answered(null, false)
    const actions: FolderActions = {
      ...base,
      async create(parentId) {
        const name = await collect(ui('folder.name_prompt'), ui(parentId === null ? 'folder.new' : 'folder.sub'), true)
        if (name !== null) await answered(name, true).create(parentId)
      },
      async rename(folder) {
        const name = await collect(ui('folder.rename_prompt'), ui('folder.rename'), true, folder.name)
        if (name !== null) await answered(name, true).rename(folder)
      },
      async remove(folder) {
        const yes = await collect(ui('folder.remove_confirm', { name: folder.name }), ui('folder.remove'), false)
        if (yes !== null) await answered(null, true).remove(folder)
      },
    }
    return actions
  }, [state, api, toast, collect])
}

const styles = StyleSheet.create({
  host: { flex: 1, minHeight: 0 },
  layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 50 },
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  card: { width: '100%', maxWidth: 360, maxHeight: '100%', gap: 12, padding: 16, borderRadius: 16, backgroundColor: tokens.color.menu },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: 12 },
  text: { color: tokens.color.text },
  input: { ...growing(44), paddingHorizontal: 12, borderRadius: 12, backgroundColor: tokens.color.search, color: tokens.color.text, fontSize: 16 },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  button: { minHeight: 44, minWidth: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  cancel: { color: tokens.color.dim },
  ok: { color: tokens.color.accentL, fontWeight: '500' },
})
