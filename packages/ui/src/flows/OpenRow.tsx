import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { data as shown } from '@scherff/client'
import { fade, focusedOf, growing, hoveredOf } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

interface OpenState {
  open: string | undefined
  setOpen: (id: string) => void
}

const CLOSED = ''

const OpenContext = createContext<OpenState | undefined>(undefined)

function useOpenState(): OpenState {
  const [open, setOpen] = useState<string | undefined>(undefined)
  return useMemo(() => ({ open, setOpen }), [open])
}

export function OpenRows({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <OpenContext.Provider value={useOpenState()}>
      <View>{children}</View>
    </OpenContext.Provider>
  )
}

export function useOpenRow(id: string, startOpen: boolean): { open: boolean; toggle: () => void; close: () => void } {
  const own = useOpenState()
  const { open: current, setOpen } = useContext(OpenContext) ?? own
  const open = current === undefined ? startOpen : current === id
  const close = (): void => {
    setOpen(CLOSED)
  }
  return {
    open,
    close,
    toggle: () => {
      if (open) close()
      else setOpen(id)
    },
  }
}

export interface OpenRowProps {
  id: string
  label: string
  value: string
  note?: string | undefined
  warn?: boolean | undefined
  faint?: boolean
  fixed?: boolean
  wide?: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}

export function OpenRow({
  id,
  label,
  value,
  note,
  warn = false,
  faint = false,
  fixed = false,
  wide = false,
  open,
  onToggle,
  children,
}: OpenRowProps): React.JSX.Element {
  const line = (
    <>
      <Txt numberOfLines={1} style={[styles.label, wide && styles.wide]}>
        {shown(label)}
      </Txt>
      <Txt testID={`${id}-value`} numberOfLines={1} style={[styles.value, faint && styles.dim]}>
        {shown(value)}
      </Txt>
      {note === undefined ? null : (
        <Txt testID={`${id}-note`} numberOfLines={1} style={[styles.note, warn && styles.warn]}>
          {shown(note)}
        </Txt>
      )}
    </>
  )
  if (fixed)
    return (
      <View testID={`${id}-row`} style={styles.line}>
        <View style={styles.row}>{line}</View>
      </View>
    )
  return (
    <View testID={`${id}-row`} {...data({ open: String(open) })} style={styles.line}>
      <Pressable
        testID={`${id}-toggle`}
        role="button"
        aria-expanded={open}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={(state) => [styles.row, hoveredOf(state) && styles.hot, focusedOf(state) && styles.focus, fade('background-color', motion.fast, 'ease')]}
      >
        {line}
        <View style={open ? styles.turned : undefined}>
          <Icon color={tokens.color.dim} name="chev" size={16} width={1.7} />
        </View>
      </Pressable>
      {open ? <View style={styles.body}>{children}</View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  line: { borderTopWidth: 1, borderTopColor: tokens.color.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, ...growing(44), paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 10 },
  hot: { backgroundColor: tokens.color.hover },
  focus: { outlineWidth: 2, outlineStyle: 'solid', outlineColor: tokens.color.accent, outlineOffset: -2 },
  label: { width: 96, flexShrink: 0, color: tokens.color.dim },
  wide: { width: 'auto', color: tokens.color.text },
  value: { flex: 1, minWidth: 0 },
  dim: { color: tokens.color.dim },
  note: { flexShrink: 0, maxWidth: '45%', color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  warn: { color: tokens.color.err },
  turned: { transform: [{ rotate: '180deg' }] },
  body: { marginTop: 2, marginBottom: 6, padding: 6, gap: 8, borderRadius: 10, backgroundColor: tokens.color.bg },
})
