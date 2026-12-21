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
const KIND = 'anthropic'

export interface KeyForm {
  name: string
  key: string
  error: Shown | undefined
  busy: boolean
  ready: boolean
  setName: (name: string) => void
  setKey: (key: string) => void
  save: () => Promise<void>
}

export function useKeyForm(onClose: () => void): KeyForm {
  const session = useSession()
  const [name, setNameState] = useState('')
  const [key, setKeyState] = useState('')
  const [error, setError] = useState<Shown | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const label = name.trim()
  const ready = label !== '' && key.trim() !== ''
  const save = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    const failure = await attempt(session, { type: 'connection.save', kind: KIND, label, key: key.trim() })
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
    name,
    key,
    error,
    busy,
    ready,
    setName: (next) => {
      setNameState(next)
      setError(undefined)
    },
    setKey: (next) => {
      setKeyState(next)
      setError(undefined)
    },
    save,
  }
}

export function KeyFields({ form }: { form: KeyForm }): React.JSX.Element {
  return (
    <>
      <Choice
        id="ac-kind"
        label={ui('models.form_kind')}
        options={[{ value: KIND, label: ui('models.kind_anthropic') }]}
        value={KIND}
        onChange={() => undefined}
      />
      <Label>{shown(ui('models.form_name'))}</Label>
      <Field testID="ac-name" maxLength={NAME_MAX} value={form.name} autoCapitalize="none" onChangeText={form.setName} />
      <Label>{shown(ui('models.form_key'))}</Label>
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
