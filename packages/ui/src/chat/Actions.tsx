import { buttonRows } from '@scherff/client'
import type { ButtonView } from '@scherff/client'
import type { ActionButton, Locale, Message } from '@scherff/sdk/browser'
import { memo, useEffect, useMemo, useState } from 'react'
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native'
import { tokens } from '../theme/tokens'
import { data } from '../ui/data'
import { Spinner, useLate } from '../shell/Loader'
import { useActionRun } from './use-action-run'

const FLASH_MS = 350

interface PillProps {
  id: string
  text: string
  on: boolean
  busy: boolean
  onPress: () => void
}

export function Pill({ id, text, on, busy, onPress }: PillProps) {
  const [flash] = useState(() => new Animated.Value(0))
  const spinning = useLate(busy)
  const resting = on ? tokens.color.kbActive : tokens.color.kb
  const background = flash.interpolate({ inputRange: [0, 1], outputRange: [resting, tokens.color.kbActive] })

  useEffect(
    () => () => {
      flash.stopAnimation()
    },
    [flash],
  )

  const press = () => {
    flash.setValue(1)
    Animated.timing(flash, { toValue: 0, duration: FLASH_MS, useNativeDriver: false }).start()
    onPress()
  }

  return (
    <Pressable
      testID="action"
      {...data({ id })}
      accessibilityLabel={text}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy, selected: on }}
      disabled={busy}
      hitSlop={{ top: 3, bottom: 3 }}
      onPress={press}
      style={({ pressed }) => [pillStyles.slot, pressed && pillStyles.pressed, busy && pillStyles.busy]}
    >
      <Animated.View style={[pillStyles.button, { backgroundColor: background }]}>
        <Text style={[pillStyles.text, spinning && pillStyles.hidden]}>{text}</Text>
        {spinning ? (
          <View style={pillStyles.spin}>
            <Spinner />
          </View>
        ) : null}
      </Animated.View>
    </Pressable>
  )
}

interface ButtonProps {
  item: ButtonView
  busy: boolean
  onPress: (button: ActionButton) => void
}

function ActionPill({ item, busy, onPress }: ButtonProps) {
  return (
    <Pill
      busy={busy}
      id={item.button.id}
      on={item.on}
      text={item.text}
      onPress={() => {
        onPress(item.button)
      }}
    />
  )
}

interface Props {
  message: Message
  locale: Locale
}

export const Actions = memo(function Actions({ message, locale }: Props) {
  const rows = useMemo(() => buttonRows(locale, message), [locale, message])
  const { busy, run } = useActionRun()
  return (
    <>
      {rows.map((row) => (
        <View key={row[0]?.button.id} style={pillStyles.row}>
          {row.map((item) => (
            <ActionPill busy={busy.has(item.button.id)} item={item} key={item.button.id} onPress={run} />
          ))}
        </View>
      ))}
    </>
  )
})

export const pillStyles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 4, marginTop: 4 },
  slot: { flexGrow: 1, flexShrink: 1 },
  pressed: { transform: [{ scale: 0.97 }] },
  busy: { opacity: 0.75 },
  button: { minHeight: 38, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  text: { color: tokens.color.text, fontFamily: tokens.font.family, fontWeight: '500', fontSize: 14, lineHeight: 18, textAlign: 'center' },
  hidden: { opacity: 0 },
  spin: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
})
