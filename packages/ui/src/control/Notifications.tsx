import { StyleSheet, View } from 'react-native'
import { ApiFailure, notificationsOn, setNotificationsEnabled, ui } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { SwitchRow } from './rows'

export function NotificationsSection(): React.JSX.Element {
  const { state, api, toast } = useSession()
  const on = useAppState((value) => notificationsOn(value))
  useAppState((value) => value.locale)
  return (
    <View style={styles.box}>
      <SwitchRow
        first
        testID="setting-notifications"
        label={ui('notify.title')}
        hint={ui('notify.hint')}
        on={on}
        onPress={async () => {
          try {
            await api.setPrefs({ notificationsEnabled: !on })
            setNotificationsEnabled(state, !on)
          } catch (error) {
            if (!(error instanceof ApiFailure)) throw error
            toast(ui('chat.action_failed'))
          }
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { marginTop: -8 },
})
