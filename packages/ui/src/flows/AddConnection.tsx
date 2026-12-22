import { useEffect, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import { attempt, data as shown, ui } from '@scherff/client'
import type { Shown } from '@scherff/client'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Choice } from './Choice'
import { Field, Label } from './Dialog'

const NAME_MAX = 60
const KINDS = ['anthropic', 'gemini', 'openai'] as const
const KIND_LABELS = { anthropic: 'models.kind_anthropic', gemini: 'models.kind_gemini', openai: 'models.kind_openai' } as const

type ConnectionKind = (typeof KINDS)[number]

export interface KeyForm {
  kind: ConnectionKind
  name: string
  key: string
  url: string
  context: string
  error: Shown | undefined
  busy: boolean
  ready: boolean
  setName: (name: string) => void
  setKey: (key: string) => void
  setKind: (kind: ConnectionKind) => void
  setUrl: (url: string) => void
  setContext: (context: string) => void
  save: () => Promise<void>
}

function payload(kind: ConnectionKind, label: string, key: string, address: string, context: string) {
  return {
    type: 'connection.save' as const,
    kind,
    label,
    ...(kind === 'openai' ? { baseUrl: address, ...(context === '' ? {} : { context: Number(context) }) } : {}),
    ...(kind === 'openai' && key === '' ? {} : { key }),
  }
}

export function useKeyForm(onClose: () => void): KeyForm {
  const session = useSession()
  const [name, setNameState] = useState('')
  const [key, setKeyState] = useState('')
  const [kind, setKindState] = useState<ConnectionKind>('anthropic')
  const [url, setUrlState] = useState('')
  const [context, setContextState] = useState('')
  const [error, setError] = useState<Shown | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const edit =
    <T extends string>(set: (value: T) => void, clean: (value: T) => T = (value) => value) =>
    (next: T): void => {
      set(clean(next))
      setError(undefined)
    }
  const label = name.trim()
  const address = url.trim()
  const ready = label !== '' && (kind === 'openai' ? address !== '' : key.trim() !== '')
  const save = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    const failure = await attempt(session, payload(kind, label, key.trim(), url.trim(), context))
    if (!alive.current) return
    setBusy(false)
    if (failure !== undefined) {
      setError(failure.text)
      return
    }
    setKeyState('')
    onClose()
  }
  return {
    kind,
    name,
    key,
    url,
    context,
    error,
    busy,
    ready,
    setName: edit(setNameState),
    setKey: edit(setKeyState),
    setKind: edit<string>((next) => {
      setKindState(next as ConnectionKind)
    }),
    setUrl: edit(setUrlState),
    setContext: edit(setContextState, (text) => text.replace(/\D/g, '')),
    save,
  }
}

export function KeyFields({ form }: { form: KeyForm }): React.JSX.Element {
  return (
    <>
      <Choice
        id="ac-kind"
        label={ui('models.form_kind')}
        options={KINDS.map((value) => ({ value, label: ui(KIND_LABELS[value]) }))}
        value={form.kind}
        onChange={(value) => {
          form.setKind(value as ConnectionKind)
        }}
      />
      <Label>{shown(ui('models.form_name'))}</Label>
      <Field testID="ac-name" maxLength={NAME_MAX} value={form.name} autoCapitalize="none" onChangeText={form.setName} />
      {form.kind === 'openai' ? (
        <>
          <Label>{shown(ui('models.form_url'))}</Label>
          <Field testID="ac-url" value={form.url} autoCapitalize="none" autoCorrect={false} spellCheck={false} onChangeText={form.setUrl} />
          <Label>{shown(ui('models.form_context'))}</Label>
          <Field testID="ac-context" value={form.context} inputMode="numeric" autoCapitalize="none" onChangeText={form.setContext} />
        </>
      ) : null}
      <Label>{shown(ui(form.kind === 'openai' ? 'models.form_key_optional' : 'models.form_key'))}</Label>
      <Field
        testID="ac-key"
        value={form.key}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        onChangeText={form.setKey}
      />
      {form.error === undefined ? null : (
        <Txt testID="ac-error" style={styles.error}>
          {form.error}
        </Txt>
      )}
    </>
  )
}

const styles = StyleSheet.create({
  error: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
