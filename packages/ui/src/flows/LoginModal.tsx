import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ComponentRef } from 'react'
import { Platform, Pressable, StyleSheet, TextInput } from 'react-native'
import { ui } from '@scherff/client'
import { useControl } from '../control/context'
import { compact, useLayout } from '../layout'
import { useHost } from '../host'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dialog, Field, FootButton, SHEET_MAX } from './Dialog'
import type { LoginView } from './LoginSend'

function OpenLink({ href }: { href: string | undefined }): React.JSX.Element {
  const host = useHost()
  const web = Platform.OS === 'web'
  const link = web && href !== undefined ? { href, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } : {}
  return (
    <Pressable
      testID="login-open"
      role="link"
      aria-disabled={href === undefined}
      disabled={href === undefined}
      {...link}
      onPress={
        web || href === undefined
          ? undefined
          : () => {
              host.openUrl(href)
            }
      }
      style={[styles.open, href === undefined && styles.openOff]}
    >
      <Txt style={styles.openText}>{ui('login.account_open')}</Txt>
    </Pressable>
  )
}

function Body({ view }: { view: LoginView }): React.JSX.Element {
  const { login } = useControl()
  const narrow = compact(useLayout(), SHEET_MAX)
  const code = useRef<ComponentRef<typeof TextInput>>(null)
  useEffect(() => {
    code.current?.focus()
  }, [view.focus, view.codeHidden])
  const { flow } = view
  return (
    <Dialog
      testID="logindlg"
      title={ui(flow.kind === 'account' ? 'login.account_title' : 'login.provider_title', { provider: flow.label })}
      onClose={login.close}
      sheet={narrow}
      foot={
        <>
          <FootButton testID="login-cancel" label={ui('login.account_cancel')} onPress={login.close} disabled={view.sent} />
          <FootButton testID="login-retry" label={ui('login.retry')} onPress={login.retry} primary hidden={view.retryHidden} disabled={view.retryDisabled} />
          <FootButton testID="login-send" label={ui('login.account_send')} onPress={login.send} primary hidden={view.sendHidden} busy={view.sent} />
        </>
      }
    >
      <Txt testID="login-hint" style={styles.hint}>
        {ui(flow.kind === 'account' ? 'login.account_hint' : 'login.provider_hint')}
      </Txt>
      <OpenLink href={view.href} />
      {view.href === undefined && !view.codeHidden ? (
        <Txt testID="login-waiting" style={styles.hint}>
          {ui('login.waiting')}
        </Txt>
      ) : null}
      {view.codeHidden ? null : (
        <Field
          ref={code}
          testID="login-code"
          editable={!view.sent}
          value={view.code}
          placeholder={ui('login.account_code')}
          onChangeText={login.setCode}
          onSubmitEditing={login.send}
          submitBehavior="submit"
        />
      )}
      <Txt
        testID="login-status"
        role="status"
        {...data({ state: view.status.state })}
        style={[styles.status, view.status.state === 'none' && styles.none, view.status.state === 'error' && styles.error]}
      >
        {view.status.text}
      </Txt>
    </Dialog>
  )
}

export function LoginDialog(): React.JSX.Element | null {
  const { login, open } = useControl()
  const view = useSyncExternalStore(login.subscribe, login.snapshot)
  if (!open || view === undefined) return null
  return <Body view={view} />
}

const styles = StyleSheet.create({
  hint: { color: tokens.color.dim, fontSize: 14, lineHeight: 18.375 },
  open: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10, backgroundColor: tokens.color.field, alignItems: 'center' },
  openOff: { opacity: 0.5, pointerEvents: 'none' },
  openText: { color: tokens.color.accentL, fontWeight: '600', fontSize: 14, lineHeight: 18.375 },
  status: { fontSize: 14, lineHeight: 18.375, color: tokens.color.dim },
  none: { display: 'none' },
  error: { color: tokens.color.err },
})
