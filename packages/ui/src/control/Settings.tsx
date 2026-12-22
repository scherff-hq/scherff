import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { ApiFailure, perform, setLocale, ui } from '@scherff/client'
import type { Shown, WebKey } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import type { Locale } from '@scherff/sdk/browser'
import { hoveredOf } from '../list/touch'
import { useBusy, useLate, Spinner } from '../shell/Loader'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { controlFade, instant } from './parts'
import { VoiceServers } from './VoiceServers'

type Mode = DashboardState['mode']
type Mirror = DashboardState['mirror']

export const MODES: Record<Mode, { label: WebKey; to: WebKey }> = {
  desk: { label: 'control.mode_desk', to: 'control.to_desk' },
  away: { label: 'control.mode_away', to: 'control.to_away' },
}

export const MIRRORS: Record<Mirror, { label: WebKey; to: WebKey }> = {
  text: { label: 'control.mirror_text', to: 'control.to_text' },
  summary: { label: 'control.mirror_summary', to: 'control.to_summary' },
  full: { label: 'control.mirror_full', to: 'control.to_full' },
}

const MIRROR_ORDER: Mirror[] = ['text', 'summary', 'full']
export const LOCALES: Record<Locale, string> = { en: 'English', tr: 'Türkçe' }

export function Setting({
  kind,
  testID,
  label,
  action,
  disabled = false,
  run,
}: {
  kind: string
  testID?: string
  label?: string
  action: string
  disabled?: boolean
  run: () => Promise<unknown>
}): React.JSX.Element {
  const { busy, run: guard } = useBusy()
  const late = useLate(busy)
  return (
    <Pressable
      testID={testID ?? `setting-${kind}`}
      role="button"
      accessibilityState={{ disabled: busy || disabled, busy }}
      disabled={busy || disabled}
      {...instant}
      {...data({ kind })}
      onPress={() => {
        void guard(run)
      }}
      style={(state) => [
        styles.set,
        hoveredOf(state) && { backgroundColor: tokens.color.hover2 },
        state.pressed && { backgroundColor: tokens.color.accent },
        controlFade,
        busy && { opacity: 0.75 },
        disabled && styles.off,
      ]}
    >
      {label === undefined ? null : (
        <Txt testID="setting-label" style={[styles.label, busy && late && styles.hidden]}>
          {label}
        </Txt>
      )}
      <Txt testID="setting-action" style={[styles.action, busy && late && styles.hidden]}>
        {action}
      </Txt>
      {busy ? <Spinner color={tokens.color.text} style={styles.center} /> : null}
    </Pressable>
  )
}

function checkForUpdates(check: () => Promise<'ready' | 'current' | 'app'>, toast: (text: Shown) => void): () => Promise<void> {
  return async () => {
    try {
      toast(ui(`control.update_${await check()}`))
    } catch (error) {
      toast(ui('control.update_failed', { reason: error instanceof Error ? error.message : String(error) }))
    }
  }
}

function UpdateSetting(): React.JSX.Element | null {
  const { host, toast } = useSession()
  if (host.checkForUpdates === undefined) return null
  return (
    <Setting
      kind="update"
      {...(host.appVersion === undefined ? {} : { label: host.appVersion })}
      action={ui('control.update_check')}
      run={checkForUpdates(host.checkForUpdates, toast)}
    />
  )
}

interface BarProps {
  dashboard: DashboardState
  toggleVoice: () => Promise<void>
}

function SettingsBar({ dashboard, toggleVoice }: BarProps): React.JSX.Element {
  const session = useSession()
  const { state, api, toast } = session
  const locale = useAppState((value) => value.locale)
  const otherMode: Mode = dashboard.mode === 'desk' ? 'away' : 'desk'
  const nextMirror = MIRROR_ORDER[(MIRROR_ORDER.indexOf(dashboard.mirror) + 1) % MIRROR_ORDER.length] ?? 'text'
  const next: Locale = locale === 'en' ? 'tr' : 'en'
  const leave = (run: () => Promise<void>) => async (): Promise<void> => {
    try {
      await run()
      session.host.onLoggedOut?.()
      session.leave()
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error
      toast(ui('chat.action_failed'))
    }
  }
  return (
    <View style={styles.bar}>
      <Setting
        kind="mode"
        label={ui(MODES[dashboard.mode].label)}
        action={ui(MODES[otherMode].to)}
        run={() => perform(session, { type: 'settings.mode', mode: otherMode })}
      />
      <Setting
        kind="mirror"
        label={ui(MIRRORS[dashboard.mirror].label)}
        action={ui(MIRRORS[nextMirror].to)}
        run={() => perform(session, { type: 'settings.mirror', level: nextMirror })}
      />
      {dashboard.sync === undefined ? null : (
        <Setting
          kind="sync"
          action={ui(dashboard.sync ? 'control.sync_on' : 'control.sync_off')}
          run={() => perform(session, { type: 'settings.sync', on: dashboard.sync !== true })}
        />
      )}
      <Setting
        kind="language"
        label={ui('control.language')}
        action={LOCALES[next]}
        run={async () => {
          try {
            await api.setPrefs({ locale: next })
            setLocale(state, next)
          } catch (error) {
            if (!(error instanceof ApiFailure)) throw error
            toast(ui('chat.action_failed'))
          }
        }}
      />
      <Setting kind="voice" action={ui('voice.servers')} run={toggleVoice} />
      <UpdateSetting />
      <Setting kind="logout" testID="ctl-logout" action={ui('control.logout')} run={leave(() => api.logout())} />
      <Setting kind="logout-all" testID="ctl-logout-all" action={ui('control.logout_all')} run={leave(() => api.logoutAll())} />
    </View>
  )
}

export function Settings({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const [voiceOpen, setVoiceOpen] = useState(false)
  return (
    <View style={styles.wrap}>
      <SettingsBar
        dashboard={dashboard}
        toggleVoice={() => {
          setVoiceOpen((open) => !open)
          return Promise.resolve()
        }}
      />
      {voiceOpen ? <VoiceServers /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  set: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 1,
    backgroundColor: tokens.color.field,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 14,
    position: 'relative',
    maxWidth: '100%',
  },
  label: { fontSize: 12, lineHeight: 15.75, color: tokens.color.dim },
  action: { fontSize: 14, lineHeight: 18.375 },
  hidden: { opacity: 0 },
  off: { opacity: 0.5 },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
})
