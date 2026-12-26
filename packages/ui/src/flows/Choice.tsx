import type { ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { data as shown, ui } from '@scherff/client'
import { fade, hoveredOf } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Icon } from '../ui/Icon'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { OpenRow, useOpenRow } from './OpenRow'

export interface Option {
  value: string
  label: string
  note?: string | undefined
  warn?: boolean | undefined
  group?: string | undefined
  disabled?: boolean | undefined
}

export function Dot({ on }: { on: boolean }): React.JSX.Element {
  return (
    <View testID="choice-dot" style={[styles.dot, on && styles.dotOn]}>
      {on ? <View style={styles.dotCore} /> : null}
    </View>
  )
}

export function Box({ on }: { on: boolean }): React.JSX.Element {
  return (
    <View testID="choice-box" style={[styles.box, on && styles.boxOn]}>
      {on ? <Icon color={tokens.color.onAccent} name="check" size={12} width={3} /> : null}
    </View>
  )
}

function Tick({ on }: { on: boolean }): React.JSX.Element {
  return (
    <View testID="choice-tick" style={styles.tick}>
      {on ? <Icon color={tokens.color.accentL} name="check" size={16} width={2.2} /> : null}
    </View>
  )
}

export function RowButton({
  testID,
  extra,
  on,
  onPress,
  chip = false,
  children,
}: {
  testID: string
  extra: Record<string, string>
  on: boolean
  onPress: () => void
  chip?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <Pressable
      testID={testID}
      role="button"
      accessibilityState={{ selected: on }}
      {...data({ ...extra, on: String(on) })}
      onPress={onPress}
      style={(state) => [styles.row, chip && styles.chipRow, hoveredOf(state) && styles.hot, fade('background-color', motion.fast, 'ease')]}
    >
      {children}
    </Pressable>
  )
}

export interface ChoiceProps {
  id: string
  label: string
  options: Option[]
  value: string
  onChange: (value: string) => void
  hint?: string
}

function OptionRow({ option, on, onPress }: { option: Option; on: boolean; onPress: () => void }): React.JSX.Element {
  if (option.disabled === true)
    return (
      <Txt testID="choice-blocked" style={styles.blocked}>
        {shown(option.label)}
      </Txt>
    )
  return (
    <RowButton testID="choice" extra={{ id: option.value }} on={on} onPress={onPress}>
      <Tick on={on} />
      <Txt numberOfLines={1} style={styles.text}>
        {shown(option.label)}
      </Txt>
      {option.note === undefined ? null : (
        <Txt testID="choice-note" numberOfLines={1} style={[styles.note, option.warn === true && styles.warn]}>
          {shown(option.note)}
        </Txt>
      )}
    </RowButton>
  )
}

export function Choice({ id, label, options, value, onChange, hint }: ChoiceProps): React.JSX.Element {
  const picked = options.find((option) => option.value === value && option.disabled !== true)
  const { open, toggle, close } = useOpenRow(id, picked === undefined)
  return (
    <OpenRow
      id={id}
      label={label}
      value={picked?.label ?? ui('new.choose')}
      note={picked?.note ?? picked?.group}
      warn={picked?.warn}
      faint={picked === undefined}
      fixed={options.length < 2 && picked !== undefined}
      open={open}
      onToggle={toggle}
    >
      <ScrollView testID={id} style={styles.scroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {options.map((option, at) => (
          <View key={`${option.group ?? ''}/${option.value}`}>
            {option.group === undefined || option.group === options[at - 1]?.group ? null : (
              <Txt testID="choice-group" style={styles.group}>
                {shown(option.group)}
              </Txt>
            )}
            <OptionRow
              option={option}
              on={option.value === value}
              onPress={() => {
                if (option.value !== value) onChange(option.value)
                close()
              }}
            />
          </View>
        ))}
      </ScrollView>
      {hint === undefined ? null : (
        <Txt testID={`${id}-hint`} style={styles.hint}>
          {shown(hint)}
        </Txt>
      )}
    </OpenRow>
  )
}

export function Segments({ id, label, options, value, onChange, busy = false }: Omit<ChoiceProps, 'hint'> & { busy?: boolean }): React.JSX.Element {
  return (
    <View testID={id} role="group" aria-label={label} aria-disabled={busy} style={styles.segments}>
      {options.map((option) => {
        const on = option.value === value
        return (
          <Pressable
            key={option.value}
            testID="choice"
            role="button"
            accessibilityState={{ selected: on, disabled: busy || option.disabled === true }}
            disabled={busy || option.disabled === true}
            {...data({ id: option.value, on: String(on) })}
            onPress={() => {
              if (!on) onChange(option.value)
            }}
            style={(state) => [
              styles.segment,
              hoveredOf(state) && styles.hot,
              on && styles.segmentOn,
              option.disabled === true && styles.segmentOff,
              fade('background-color', motion.fast, 'ease'),
            ]}
          >
            <Txt numberOfLines={1} style={[styles.segmentText, on && styles.segmentTextOn]}>
              {shown(option.label)}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}

const small = { fontSize: 13, lineHeight: 17.0625 }

const styles = StyleSheet.create({
  scroll: { maxHeight: 280, flexGrow: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10 },
  chipRow: { maxWidth: '100%', gap: 8, paddingVertical: 7, paddingLeft: 10, paddingRight: 12, backgroundColor: tokens.color.field },
  hot: { backgroundColor: tokens.color.hover2 },
  text: { minWidth: 0, flexGrow: 1, flexShrink: 1 },
  tick: { width: 16, flexShrink: 0 },
  note: { flexShrink: 0, maxWidth: '45%', color: tokens.color.dim, ...small },
  warn: { color: tokens.color.err },
  group: { color: tokens.color.accentL, ...small, fontWeight: '600', paddingHorizontal: 10, paddingTop: 8, paddingBottom: 2 },
  blocked: { color: tokens.color.err, ...small, paddingLeft: 36, paddingRight: 10, paddingVertical: 6 },
  hint: { color: tokens.color.dim, ...small, paddingHorizontal: 10, paddingBottom: 4 },
  segments: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, padding: 3, borderRadius: 10, backgroundColor: tokens.color.field },
  segment: { flexGrow: 1, flexShrink: 1, minWidth: 0, alignItems: 'center', paddingVertical: 7, paddingHorizontal: 8, borderRadius: 8 },
  segmentOn: { backgroundColor: tokens.color.accent },
  segmentOff: { opacity: 0.4 },
  segmentText: { fontSize: 14, lineHeight: 18.375, color: tokens.color.dim },
  segmentTextOn: { color: tokens.color.onAccent, fontWeight: '600' },
  box: { width: 16, height: 16, borderRadius: 4, borderWidth: 2, borderColor: tokens.color.dim, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  boxOn: { borderColor: tokens.color.accent, backgroundColor: tokens.color.accent },
  dot: {
    width: 16,
    height: 16,
    flexGrow: 0,
    flexShrink: 0,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: tokens.color.dim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotOn: { borderColor: tokens.color.accent },
  dotCore: { width: 8, height: 8, borderRadius: 4, backgroundColor: tokens.color.accent },
})
