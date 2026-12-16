import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { addMachine, data as shown, installCommand, MACHINE_NAME_MAX, ui } from '@scherff/client'
import type { IssuedMachine } from '@scherff/sdk/browser'
import { MONO } from '../chat/text-styles'
import { Dbtn } from '../control/parts'
import { useHost } from '../host'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Dialog, Field, FootButton, Label, onButton } from './Dialog'

const RESULT_WIDTH = 560

interface Issued {
  name: string
  machine: IssuedMachine
}

function Copyable({ id, text }: { id: string; text: string }): React.JSX.Element {
  const host = useHost()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  return (
    <View testID={id} style={styles.snippet}>
      <Txt testID={`${id}-text`} selectable style={styles.code}>
        {shown(text)}
      </Txt>
      <Dbtn
        small
        testID={`${id}-copy`}
        label={ui(state === 'copied' ? 'machine.copied' : 'machine.copy')}
        onPress={() =>
          host.copy(text).then(
            () => {
              setState('copied')
            },
            () => {
              setState('failed')
            },
          )
        }
      />
      {state === 'failed' ? (
        <Txt testID={`${id}-failed`} style={styles.failed}>
          {ui('machine.copy_failed')}
        </Txt>
      ) : null}
    </View>
  )
}

function Result({ issued }: { issued: Issued }): React.JSX.Element {
  const host = useHost()
  return (
    <>
      <Txt testID="am-warning" style={styles.warning}>
        {ui('machine.token_warning')}
      </Txt>
      <Label>{shown(ui('machine.token_label'))}</Label>
      <Copyable id="am-token" text={issued.machine.token} />
      <Label>{shown(ui('machine.install_title'))}</Label>
      <Txt style={styles.hint}>{ui('machine.install_hint')}</Txt>
      <Txt testID="am-prereq" style={styles.hint}>
        {ui('machine.prereq')}
      </Txt>
      <Copyable id="am-install" text={installCommand(issued.machine, issued.name, host.hub.origin)} />
      <Txt testID="am-memory" style={styles.hint}>
        {ui('machine.memory_note')}
      </Txt>
    </>
  )
}

function useCreate(name: string): { busy: boolean; issued: Issued | undefined; create: () => void } {
  const session = useSession()
  const [busy, setBusy] = useState(false)
  const [issued, setIssued] = useState<Issued | undefined>(undefined)
  const alive = useRef(true)
  useEffect(
    () => () => {
      alive.current = false
    },
    [],
  )
  const create = (): void => {
    if (name === '' || busy) return
    setBusy(true)
    void addMachine(session, name)
      .then((added) => {
        if (!alive.current) return
        if ('failure' in added) session.toast(added.failure.text)
        else setIssued({ name, machine: added.issued })
      })
      .finally(() => {
        if (alive.current) setBusy(false)
      })
  }
  return { busy, issued, create }
}

function NameField({ name, setName }: { name: string; setName: (name: string) => void }): React.JSX.Element {
  return (
    <>
      <Label>{shown(ui('machine.name_label'))}</Label>
      <Field
        testID="am-name"
        autoFocus
        maxLength={MACHINE_NAME_MAX}
        value={name}
        placeholder={ui('machine.name_placeholder')}
        onChangeText={(text) => {
          setName(text.length > MACHINE_NAME_MAX ? text.slice(0, MACHINE_NAME_MAX) : text)
        }}
      />
      <Txt testID="am-prereq" style={styles.hint}>
        {ui('machine.prereq')}
      </Txt>
      <Txt testID="am-memory" style={styles.hint}>
        {ui('machine.memory_note')}
      </Txt>
    </>
  )
}

export function AddMachine({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [name, setName] = useState('')
  const trimmed = name.trim()
  const { busy, issued, create } = useCreate(trimmed)
  return (
    <Dialog
      testID="addmachine"
      title={ui('machine.title')}
      onClose={onClose}
      focusLayer
      {...(issued === undefined ? {} : { width: RESULT_WIDTH })}
      onEnter={(el) => {
        if (onButton(el) || issued !== undefined) return false
        create()
        return true
      }}
      foot={
        issued === undefined ? (
          <>
            <FootButton testID="am-cancel" label={ui('new.cancel')} onPress={onClose} />
            <FootButton testID="am-create" label={ui('machine.create')} onPress={create} primary disabled={trimmed === ''} busy={busy} />
          </>
        ) : (
          <FootButton testID="am-done" label={ui('machine.done')} onPress={onClose} primary />
        )
      }
    >
      {issued === undefined ? <NameField name={name} setName={setName} /> : <Result issued={issued} />}
    </Dialog>
  )
}

const styles = StyleSheet.create({
  warning: {
    color: tokens.color.warn,
    fontSize: 14,
    lineHeight: 18.375,
    backgroundColor: tokens.color.warnBg,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  snippet: { flexDirection: 'column', alignItems: 'flex-start', gap: 6, backgroundColor: tokens.color.field, borderRadius: 10, padding: 10 },
  code: { width: '100%', color: tokens.color.codeText, fontFamily: MONO, fontSize: 13, lineHeight: 18, overflowWrap: 'anywhere' } as never,
  failed: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
