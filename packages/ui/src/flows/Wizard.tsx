import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentRef, Dispatch, SetStateAction } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'
import type { TextInputKeyPressEvent } from 'react-native'
import { addRepo, data as shown, githubRepoName, repoFlow, ui } from '@scherff/client'
import type { Button, Ctx, Machine, WebKey } from '@scherff/client'
import { Pill, pillStyles } from '../chat/Actions'
import { bubbleStyle } from '../chat/Message'
import { Tail } from '../chat/Tail'
import { useControl } from '../control/context'
import { useReveal } from '../control/reveal'
import { compact, useLayout } from '../layout'
import { useSession } from '../session'
import { ChoiceSkeleton } from '../shell/Skeleton'
import { floating } from '../shell/floating'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Field } from './Dialog'
import { growing } from '../list/touch'

const NARROW_MAX = 760

interface Step {
  text: string
  buttons: Button[]
}

type Shown = { kind: 'step'; step: Step } | { kind: 'wait'; id: number } | undefined

function pickMachine(ctx: Ctx, next: (machine: Machine) => void): void {
  const list = (ctx.env.state.dashboard?.machines ?? []).filter((machine) => machine.online)
  const only = list[0]
  if (list.length === 0) ctx.say('wizard.no_machine')
  else if (list.length === 1 && only !== undefined) next(only)
  else
    ctx.show(
      ui('wizard.pick_machine'),
      list.map((machine) => ({
        text: ui('wizard.machine_button', { name: machine.name }),
        run: () => {
          next(machine)
        },
      })),
    )
}

function Bubble({ step, back }: { step: Step; back: Button }): React.JSX.Element {
  const narrow = useLayout().mode === 'narrow'
  const buttons = [...step.buttons, back]
  return (
    <View testID="flow-step" style={[styles.msg, { maxWidth: narrow ? floating.narrow.messageMaxWidth : floating.messageMaxWidth }]}>
      <View style={styles.column}>
        <View testID="flow-bubble" style={bubbleStyle(false, true)}>
          <Tail color={tokens.color.in} own={false} />
          <Txt>{shown(step.text)}</Txt>
        </View>
        {buttons.map((button, index) => (
          <View key={index} testID="flow-row" style={[pillStyles.row, styles.row]}>
            <Pill id={String(index)} text={button.text} on={false} busy={false} onPress={button.run} />
          </View>
        ))}
      </View>
    </View>
  )
}

interface Setters {
  setView: Dispatch<SetStateAction<Shown>>
  setText: (text: string) => void
  setAddressNow: (value: string | undefined) => void
  clear: () => void
  wait: { current: number }
}

function buildCtx(env: Ctx['env'], { setView, setText, setAddressNow, clear, wait }: Setters): Ctx {
  return {
    env,
    show: (message, buttons) => {
      setAddressNow(undefined)
      setView({ kind: 'step', step: { text: message, buttons } })
    },
    say: (key: WebKey) => {
      setView({ kind: 'step', step: { text: ui(key), buttons: [] } })
    },
    clear,
    wait: () => {
      setAddressNow(undefined)
      wait.current += 1
      const id = wait.current
      setView({ kind: 'wait', id })
      return () => {
        setView((now) => (now?.kind === 'wait' && now.id === id ? undefined : now))
      }
    },
    expectAddress: (machineId) => {
      setText('')
      setAddressNow(machineId)
    },
  }
}

interface WizardState {
  view: Shown
  address: string | undefined
  text: string
  setText: (text: string) => void
  input: React.RefObject<ComponentRef<typeof TextInput> | null>
  clear: () => void
  press: (raw: TextInputKeyPressEvent) => void
}

function useWizard(): WizardState {
  const session = useSession()
  const { state } = session
  const { repoRun } = useControl()
  const [view, setView] = useState<Shown>(undefined)
  const [address, setAddress] = useState<string | undefined>(undefined)
  const [text, setText] = useState('')
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const addressRef = useRef<string | undefined>(undefined)
  const wait = useRef(0)
  const first = useRef(repoRun)
  const setAddressNow = useCallback((value: string | undefined) => {
    addressRef.current = value
    setAddress(value)
  }, [])
  const clear = useCallback(() => {
    setAddressNow(undefined)
    setView(undefined)
  }, [setAddressNow])
  const ctx = useRef<Ctx | undefined>(undefined)
  const submit = (value: string): void => {
    const target = state.dashboard?.machines.find((machine) => machine.id === addressRef.current)
    const current = ctx.current
    if (target === undefined || current === undefined) return
    const repo = value.trim()
    const label = githubRepoName(repo)
    if (label === undefined) current.say('wizard.invalid_address')
    else addRepo(current, target, label, repo)
  }
  ctx.current ??= buildCtx(session, { setView, setText, setAddressNow, clear, wait })
  useEffect(() => {
    const current = ctx.current
    if (repoRun === first.current || current === undefined) return
    first.current = repoRun
    pickMachine(current, (machine) => {
      repoFlow(current, machine)
    })
  }, [repoRun])
  useEffect(() => {
    if (address !== undefined) input.current?.focus()
  }, [address, view])
  const press = (raw: TextInputKeyPressEvent): void => {
    const event = raw as unknown as { key?: string; isComposing?: boolean; preventDefault: () => void }
    const key = event.key ?? raw.nativeEvent.key
    const composing = event.isComposing === true || (raw.nativeEvent as { isComposing?: boolean }).isComposing === true
    if (key !== 'Enter' || composing) return
    event.preventDefault()
    submit(text)
  }
  return { view, address, text, setText, input, clear, press }
}

export function Wizard(): React.JSX.Element | null {
  const narrow = compact(useLayout(), NARROW_MAX)
  const { view, address, text, setText, input, clear, press } = useWizard()
  const reveal = useReveal()
  const flow = useRef<ComponentRef<typeof View>>(null)
  useEffect(() => {
    if (view?.kind === 'step') reveal(flow.current)
  }, [view, reveal])
  if (view === undefined && address === undefined) return null
  return (
    <View ref={flow} testID="flow" style={[styles.flow, narrow && styles.flowNarrow]}>
      {view?.kind === 'step' ? <Bubble step={view.step} back={{ text: ui('wizard.back'), run: clear }} /> : null}
      {view?.kind === 'wait' ? <ChoiceSkeleton /> : null}
      {address === undefined ? null : (
        <Field
          ref={input}
          testID="flow-address"
          value={text}
          placeholder={shown('https://github.com/owner/repo')}
          onChangeText={setText}
          onKeyPress={press}
          style={styles.address}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  flow: { flexDirection: 'column', width: '100%', maxWidth: 960, alignSelf: 'center', paddingHorizontal: 12 },
  flowNarrow: { paddingHorizontal: 8 },
  msg: { marginTop: 8, flexDirection: 'row', alignSelf: 'flex-start', minWidth: 0 },
  column: { minWidth: 0, flexShrink: 1, flexDirection: 'column', alignItems: 'stretch' },
  row: { marginTop: 4 },
  address: {
    width: '100%',
    ...growing(21),
    borderWidth: 2,
    borderStyle: 'inset',
    borderColor: 'rgb(118, 118, 118)',
    borderRadius: 0,
    paddingVertical: 1,
    paddingHorizontal: 2,
    backgroundColor: '#ffffff',
    color: '#000000',
    fontFamily: 'Arial',
    fontSize: 13.3333,
    lineHeight: 'normal',
    outlineStyle: 'auto',
  } as never,
})
