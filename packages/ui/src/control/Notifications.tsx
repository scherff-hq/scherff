import { StyleSheet, View } from 'react-native'
import { ApiFailure, notificationsOn, setNotificationsEnabled, ui } from '@scherff/client'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { Setting } from './Settings'

export function NotificationsSection(): React.JSX.Element {
  const { state, api, toast } = useSession()
  const on = useAppState((value) => notificationsOn(value))
  useAppState((value) => value.locale)
  return (
    <View style={styles.box}>
      <Setting
        kind="notifications"
        label={ui(on ? 'notify.on' : 'notify.off')}
        action={ui(on ? 'notify.turn_off' : 'notify.turn_on')}
        run={async () => {
          try {
            await api.setPrefs({ notificationsEnabled: !on })
            setNotificationsEnabled(state, !on)
          } catch (error) {
            if (!(error instanceof ApiFailure)) throw error
            toast(ui('chat.action_failed'))
          }
        }}
      />
      <Txt testID="notifications-hint" style={styles.hint}>
        {ui('notify.hint')}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  box: { gap: 10, alignItems: 'flex-start' },
  hint: { fontSize: 13, lineHeight: 17.0625, color: tokens.color.dim },
})
