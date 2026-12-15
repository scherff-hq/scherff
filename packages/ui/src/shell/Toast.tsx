import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { timeoutSchedule } from '../session'
import type { Schedule } from '../session'
import { tokens } from '../theme/tokens'
import { Animate } from '../ui/Animate'
import { Txt } from '../ui/Txt'

export const TOAST_MS = 3500

type ToastKind = 'info' | 'error'

type Show = (text: string, kind?: ToastKind) => void

interface Shown {
  text: string
  kind: ToastKind
  id: number
}

const ToastContext = createContext<Show | undefined>(undefined)

export function useToast(): Show {
  const show = useContext(ToastContext)
  if (show === undefined) throw new Error('useToast needs a ToastProvider')
  return show
}

export function ToastProvider({ schedule = timeoutSchedule, children }: { schedule?: Schedule; children: ReactNode }): React.JSX.Element {
  const [shown, setShown] = useState<Shown | undefined>(undefined)
  const counter = useRef(0)
  const cancel = useRef<(() => void) | undefined>(undefined)
  const show = useCallback<Show>(
    (text, kind = 'info') => {
      counter.current += 1
      setShown({ text, kind, id: counter.current })
      cancel.current?.()
      cancel.current = schedule(() => {
        setShown(undefined)
      }, TOAST_MS)
    },
    [schedule],
  )
  useEffect(
    () => () => {
      cancel.current?.()
    },
    [],
  )
  const value = useMemo(() => show, [show])
  return (
    <ToastContext.Provider value={value}>
      {children}
      {shown === undefined ? null : <ToastView key={shown.id} text={shown.text} kind={shown.kind} />}
    </ToastContext.Provider>
  )
}

function ToastView({ text, kind }: { text: string; kind: ToastKind }): React.JSX.Element {
  return (
    <View style={styles.holder}>
      <Animate name="toastIn" role={kind === 'error' ? 'alert' : 'status'} testID="toast" style={styles.toast}>
        <Txt style={styles.text}>{text}</Txt>
      </Animate>
    </View>
  )
}

const styles = StyleSheet.create({
  holder: { position: 'absolute', left: 0, right: 0, bottom: 80, zIndex: 70, elevation: 70, alignItems: 'center', pointerEvents: 'none' },
  toast: {
    maxWidth: '90%',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 18,
    backgroundColor: tokens.color.toast,
  },
  text: { color: tokens.color.toastText, fontSize: 14, lineHeight: 18 },
})
