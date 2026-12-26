import { StyleSheet, View } from 'react-native'
import { ApiFailure, perform, setLocale, ui } from '@scherff/client'
import type { Shown, WebKey } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import type { Locale } from '@scherff/sdk/browser'
import { OpenRow, useOpenRow } from '../flows/OpenRow'
import { useAppState, useSession } from '../session'
import { PressRow, SegmentRow, SwitchRow } from './rows'
import { VoiceServers } from './VoiceServers'

type Mode = DashboardState['mode']
type Mirror = DashboardState['mirror']

export const MODES: Record<Mode, WebKey> = { desk: 'control.mode_desk', away: 'control.mode_away' }
export const MIRRORS: Record<Mirror, WebKey> = { text: 'control.mirror_text', summary: 'control.mirror_summary', full: 'control.mirror_full' }
export const LOCALES: Record<Locale, string> = { en: 'English', tr: 'Türkçe' }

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
  return <PressRow testID="setting-update" label={ui('control.update_check')} note={host.appVersion} onPress={checkForUpdates(host.checkForUpdates, toast)} />
}

function VoiceSetting(): React.JSX.Element {
  const { open, toggle } = useOpenRow('setting-voice', false)
  return (
    <OpenRow id="setting-voice" label={ui('voice.servers')} value="" wide open={open} onToggle={toggle}>
      <VoiceServers />
    </OpenRow>
  )
}

function LanguageSetting(): React.JSX.Element {
  const { state, api, toast } = useSession()
  const locale = useAppState((value) => value.locale)
  return (
    <SegmentRow
      testID="setting-language"
      label={ui('control.language')}
      options={Object.entries(LOCALES).map(([value, label]) => ({ value, label }))}
      value={locale}
      onChange={async (value) => {
        const next = value as Locale
        try {
          await api.setPrefs({ locale: next })
          setLocale(state, next)
        } catch (error) {
          if (!(error instanceof ApiFailure)) throw error
          toast(ui('chat.action_failed'))
        }
      }}
    />
  )
}

function useLeave(): (run: () => Promise<void>) => () => Promise<void> {
  const session = useSession()
  return (run) => async () => {
    try {
      await run()
      session.host.onLoggedOut?.()
      session.leave()
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error
      session.toast(ui('chat.action_failed'))
    }
  }
}

export function Settings({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const session = useSession()
  const { api } = session
  const leave = useLeave()
  return (
    <View style={styles.rows}>
      <SegmentRow
        first
        testID="setting-mode"
        label={ui('control.mode')}
        options={Object.entries(MODES).map(([value, key]) => ({ value, label: ui(key) }))}
        value={dashboard.mode}
        onChange={(mode) => perform(session, { type: 'settings.mode', mode: mode as Mode })}
      />
      <SegmentRow
        testID="setting-mirror"
        label={ui('control.mirror')}
        options={Object.entries(MIRRORS).map(([value, key]) => ({ value, label: ui(key) }))}
        value={dashboard.mirror}
        onChange={(level) => perform(session, { type: 'settings.mirror', level: level as Mirror })}
      />
      {dashboard.sync === undefined ? null : (
        <SwitchRow
          testID="setting-sync"
          label={ui('control.sync')}
          on={dashboard.sync}
          onPress={() => perform(session, { type: 'settings.sync', on: dashboard.sync !== true })}
        />
      )}
      <LanguageSetting />
      <VoiceSetting />
      <UpdateSetting />
      <PressRow testID="ctl-logout" label={ui('control.logout')} danger onPress={leave(() => api.logout())} />
      <PressRow testID="ctl-logout-all" label={ui('control.logout_all')} danger onPress={leave(() => api.logoutAll())} />
    </View>
  )
}

const styles = StyleSheet.create({
  rows: { marginTop: -8 },
})
