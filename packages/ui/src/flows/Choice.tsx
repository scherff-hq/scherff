import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { data as shown } from '@scherff/client'
import { fade, hoveredOf } from '../list/touch'
import { motion } from '../theme/motion'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Label } from './Dialog'

export interface Option {
  value: string
  label: string
}

export function Dot({ on }: { on: boolean }): React.JSX.Element {
  return (
    <View testID="choice-dot" style={[styles.dot, on && styles.dotOn]}>
      {on ? <View style={styles.dotCore} /> : null}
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
  hidden?: boolean
}

export function Choice({ id, label, options, value, onChange, hidden = false }: ChoiceProps): React.JSX.Element {
  const group = (
    <View testID={`${id}-group`} style={[styles.group, hidden && styles.none]} aria-hidden={hidden}>
      <Label>{shown(label)}</Label>
      <View testID={id} style={styles.chips}>
        {options.map((option) => (
          <RowButton
            key={option.value}
            testID="choice"
            extra={{ id: option.value }}
            on={option.value === value}
            chip
            onPress={() => {
              if (option.value !== value) onChange(option.value)
            }}
          >
            <Dot on={option.value === value} />
            <Txt numberOfLines={1} style={styles.text}>
              {shown(option.label)}
            </Txt>
          </RowButton>
        ))}
      </View>
    </View>
  )
  return hidden ? <View testID={`${id}-slot`}>{group}</View> : group
}

const styles = StyleSheet.create({
  group: { flexShrink: 0, gap: 0 },
  none: { display: 'none' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10 },
  chipRow: { maxWidth: '100%', gap: 8, paddingVertical: 7, paddingLeft: 10, paddingRight: 12, backgroundColor: tokens.color.field },
  hot: { backgroundColor: tokens.color.hover },
  text: { minWidth: 0, flexShrink: 1 },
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
