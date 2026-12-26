import { StyleSheet, View } from 'react-native'
import { chatQuota, data as shown, ui } from '@scherff/client'
import type { ChatQuota, State } from '@scherff/client'
import { HIGH } from '../control/Usage'
import { useLayout } from '../layout'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

const selectQuota = (id: string) => (state: State) => JSON.stringify([state.locale, chatQuota(state, id)])

function nameOf(quota: ChatQuota): ReturnType<typeof shown> {
  if (quota.label !== undefined) return shown(quota.label)
  return quota.kind === 'session' ? ui('control.usage_session') : ui('control.usage_weekly')
}

export function HeadQuota({ id, place }: { id: string; place: 'below' | 'beside' }): React.JSX.Element | null {
  const { state } = useSession()
  useAppState(selectQuota(id))
  const layout = useLayout()
  const windows = chatQuota(state, id)
  if (windows.length === 0 || layout.phoneLandscape || (layout.mode === 'narrow') !== (place === 'below')) return null
  return (
    <View testID="chat-quota" style={styles.row}>
      {windows.map((quota) => (
        <View key={`${quota.kind}-${quota.label ?? ''}`} testID="chat-quota-bar" {...data({ kind: quota.kind })} style={styles.bar}>
          <Txt numberOfLines={1} style={styles.name}>
            {nameOf(quota)}
          </Txt>
          <Txt style={[styles.percent, quota.percent >= HIGH && styles.high]}>{ui('control.percent', { n: quota.percent })}</Txt>
        </View>
      ))}
    </View>
  )
}

const small = { fontSize: 13, lineHeight: 17.0625 }

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', columnGap: 12, minWidth: 0, flexShrink: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', columnGap: 5, minWidth: 0, flexShrink: 1 },
  name: { color: tokens.color.dim, ...small, flexShrink: 1, minWidth: 0, maxWidth: 110 },
  percent: { color: tokens.color.text, ...small, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 0 },
  high: { color: tokens.color.err },
})
