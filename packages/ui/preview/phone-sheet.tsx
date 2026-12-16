import type { ReactNode } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { Anim, Btn, Icon, IconBtn, T, c, useUi } from './phone-kit'

export function Sheet({
  title,
  onClose,
  children,
  footer,
  full,
}: {
  title?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  full?: boolean
}) {
  const { landscape } = useUi()
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', zIndex: 40 }}>
      <Anim name="fade-in" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,.6)' }} />
      </Anim>
      <Anim name="sheet-up" style={{ maxHeight: full === true ? '96%' : landscape ? '96%' : '88%', minHeight: 0, flexShrink: 1 }}>
        <View style={{ backgroundColor: c.panel, borderTopLeftRadius: 18, borderTopRightRadius: 18, flexShrink: 1, minHeight: 0, maxHeight: '100%' }}>
          <View style={{ alignItems: 'center', paddingTop: 8 }}>
            <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.rule }} />
          </View>
          {title === undefined ? null : (
            <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 6 }}>
              <T s={13} w="500" color={c.accentL} lines={1}>
                {title}
              </T>
            </View>
          )}
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer === undefined ? null : (
            <View style={{ borderTopWidth: 1, borderTopColor: c.line, padding: 12, flexDirection: 'row', gap: 10 }}>{footer}</View>
          )}
        </View>
      </Anim>
    </View>
  )
}

export function MenuRow({
  label,
  onPress,
  danger,
  disabled,
  on,
  chevron,
}: {
  label: string
  onPress?: () => void
  danger?: boolean
  disabled?: boolean
  on?: boolean
  chevron?: boolean
}) {
  return (
    <Btn
      onPress={disabled === true ? undefined : onPress}
      style={{ minHeight: 52, paddingHorizontal: 20, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', opacity: disabled === true ? 0.4 : 1 }}
    >
      <View style={{ flex: 1 }}>
        <T color={danger === true ? c.err : c.text}>{label}</T>
      </View>
      {on === true ? <Icon name="check" color={c.accentL} /> : null}
      {chevron === true ? (
        <View style={{ transform: [{ rotate: '-90deg' }] }}>
          <Icon name="chevron" />
        </View>
      ) : null}
    </Btn>
  )
}

export function Primary({ label, onPress, disabled, flex = 1 }: { label: string; onPress: () => void; disabled?: boolean; flex?: number }) {
  return (
    <Btn
      onPress={disabled === true ? undefined : onPress}
      hover={c.accentL}
      style={{
        flex,
        minHeight: 48,
        borderRadius: 24,
        backgroundColor: c.accent,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
        opacity: disabled === true ? 0.4 : 1,
      }}
    >
      <T w="500" color={c.onAccent}>
        {label}
      </T>
    </Btn>
  )
}

export function Ghost({ label, onPress, flex = 1 }: { label: string; onPress: () => void; flex?: number }) {
  return (
    <Btn
      onPress={onPress}
      hover={c.hover2}
      style={{ flex, minHeight: 48, borderRadius: 24, backgroundColor: c.field, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}
    >
      <T w="500">{label}</T>
    </Btn>
  )
}

export function Field({ label, value, onPress, placeholder }: { label: string; value?: string; onPress?: () => void; placeholder?: string }) {
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 6 }}>
      <T s={13} color={c.dim} style={{ textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>
        {label}
      </T>
      <Btn
        onPress={onPress}
        hover={c.hover2}
        style={{ minHeight: 48, borderRadius: 12, backgroundColor: c.field, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center' }}
      >
        <View style={{ flex: 1 }}>
          <T color={value === undefined ? c.dim : c.text} lines={1}>
            {value ?? placeholder ?? ''}
          </T>
        </View>
        {onPress === undefined ? null : <Icon name="chevron" />}
      </Btn>
    </View>
  )
}

export function Header({ title, onClose, right }: { title: string; onClose: () => void; right?: ReactNode }) {
  return (
    <View style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, backgroundColor: c.bg }}>
      <View style={{ flex: 1, paddingLeft: 12 }}>
        <T s={19} w="600" lines={1}>
          {title}
        </T>
      </View>
      {right}
      <IconBtn name="close" label="Close" onPress={onClose} color={c.dim} bg={c.panel} />
    </View>
  )
}
