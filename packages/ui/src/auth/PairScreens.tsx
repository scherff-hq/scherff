import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { ui } from '@scherff/client'
import { tokens } from '../theme/tokens'
import { useSafeInsets } from '../ui/safe'
import { Txt } from '../ui/Txt'
import { useBack } from '../ui/useBack'

export type PairError = { kind: 'invalid_code' } | { kind: 'too_many'; retryAfter: number } | { kind: 'network' } | { kind: 'certificate' } | { kind: 'server' }

export interface ConfirmView {
  pending: { hub: string } | undefined
  badLink: boolean
  current: string | undefined
  error: PairError | undefined
  working: boolean
}

export const TOUCH_MIN = 44

export function pairErrorText(error: PairError): string {
  switch (error.kind) {
    case 'invalid_code':
      return ui('app.err_code')
    case 'too_many':
      return ui('app.err_many', { seconds: error.retryAfter })
    case 'network':
      return ui('app.err_network')
    case 'certificate':
      return ui('app.err_cert')
    case 'server':
      return ui('app.err_server')
  }
}

function Page({ children }: { children: ReactNode }): React.JSX.Element {
  const insets = useSafeInsets()
  return (
    <View
      style={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, paddingLeft: insets.left + 20, paddingRight: insets.right + 20 }]}
    >
      {children}
    </View>
  )
}

function Title({ children }: { children: string }): React.JSX.Element {
  return (
    <Txt role="heading" style={styles.title}>
      {children}
    </Txt>
  )
}

function Body({ children }: { children: string }): React.JSX.Element {
  return <Txt style={styles.body}>{children}</Txt>
}

function ErrorText({ children }: { children: string }): React.JSX.Element {
  return (
    <Txt role="alert" style={styles.error}>
      {children}
    </Txt>
  )
}

function Button({
  label,
  onPress,
  quiet = false,
  disabled = false,
  testID,
}: {
  label: string
  onPress: () => void
  quiet?: boolean
  disabled?: boolean
  testID?: string
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      role="button"
      style={[styles.button, quiet ? styles.quiet : styles.solid, disabled && styles.off]}
      testID={testID}
    >
      <Txt style={[styles.label, quiet && styles.quietLabel]}>{label}</Txt>
    </Pressable>
  )
}

export function PairScreen({ onSubmit, onScan }: { onSubmit: (text: string) => boolean; onScan?: () => void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const submit = (): void => {
    setInvalid(!onSubmit(text))
  }
  return (
    <Page>
      <Title>{ui('app.pair_title')}</Title>
      <Body>{ui('app.pair_hint')}</Body>
      <View style={styles.field}>
        <Txt style={styles.fieldLabel}>{ui('app.pair_field')}</Txt>
        <TextInput
          accessibilityLabel={ui('app.pair_field')}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(next) => {
            setText(next)
            setInvalid(false)
          }}
          onSubmitEditing={submit}
          returnKeyType="go"
          selectionColor={tokens.color.accent}
          style={styles.input}
          testID="pair-field"
          value={text}
        />
      </View>
      {invalid ? <ErrorText>{ui('app.pair_link_invalid')}</ErrorText> : null}
      <Button disabled={text.trim() === ''} label={ui('app.pair_continue')} onPress={submit} testID="pair-continue" />
      {onScan === undefined ? null : <Button label={ui('app.pair_scan')} onPress={onScan} quiet testID="pair-scan" />}
    </Page>
  )
}

export function ConfirmScreen({ view, onConfirm, onCancel }: { view: ConfirmView; onConfirm: () => void; onCancel: () => void }): React.JSX.Element | null {
  const { pending, badLink, current, error, working } = view
  const shown = pending !== undefined || badLink
  useBack(shown, onCancel)
  useEffect(() => {
    if (shown) Keyboard.dismiss()
  }, [shown])
  if (!shown) return null
  if (pending === undefined) {
    return (
      <View style={styles.cover} testID="pair-confirm">
        <Page>
          <Title>{ui('app.pair_link_invalid')}</Title>
          <Button label={ui('app.confirm_no')} onPress={onCancel} testID="pair-cancel" />
        </Page>
      </View>
    )
  }
  const replacing = current !== undefined
  return (
    <View style={styles.cover} testID="pair-confirm">
      <Page>
        <Title>{ui('app.confirm_title', { hub: pending.hub })}</Title>
        <Body>{ui('app.confirm_body')}</Body>
        {replacing ? <Body>{ui('app.confirm_replace', { current, hub: pending.hub })}</Body> : null}
        {error === undefined ? null : <ErrorText>{pairErrorText(error)}</ErrorText>}
        <Button
          disabled={working}
          label={working ? ui('app.pairing') : replacing ? ui('app.confirm_replace_yes') : ui('app.confirm_yes')}
          onPress={onConfirm}
          testID="pair-confirm-yes"
        />
        <Button label={ui('app.confirm_no')} onPress={onCancel} quiet testID="pair-cancel" />
      </Page>
    </View>
  )
}

export function RevokedScreen({ onPairAgain }: { onPairAgain: () => void }): React.JSX.Element {
  return (
    <Page>
      <Title>{ui('app.revoked_title')}</Title>
      <Body>{ui('app.revoked_body')}</Body>
      <Button label={ui('app.revoked_action')} onPress={onPairAgain} testID="pair-again" />
    </Page>
  )
}

export function OutdatedScreen({ onLogout }: { onLogout: () => void }): React.JSX.Element {
  return (
    <Page>
      <Title>{ui('app.update_title')}</Title>
      <Body>{ui('app.update_body')}</Body>
      <Button label={ui('app.logout')} onPress={onLogout} quiet testID="pair-logout" />
    </Page>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tokens.color.bg, gap: 16 },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: tokens.color.bg },
  title: { fontSize: 24, fontWeight: '600', lineHeight: 31.5 },
  body: { color: tokens.color.dim, fontSize: 16, lineHeight: 22 },
  error: { color: tokens.color.err, fontSize: 15, fontWeight: '500', lineHeight: 21 },
  field: { gap: 6 },
  fieldLabel: { color: tokens.color.dim, fontSize: 14, fontWeight: '500' },
  input: {
    minHeight: TOUCH_MIN,
    borderRadius: 12,
    backgroundColor: tokens.color.field,
    color: tokens.color.text,
    fontSize: 16,
    paddingHorizontal: 14,
  },
  button: { minHeight: TOUCH_MIN, minWidth: TOUCH_MIN, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  solid: { backgroundColor: tokens.color.accent },
  quiet: { backgroundColor: tokens.color.hover },
  off: { opacity: 0.5 },
  label: { color: tokens.color.onAccent, fontSize: 16, fontWeight: '500' },
  quietLabel: { color: tokens.color.text },
})
