import { StyleSheet, View } from 'react-native'
import { data as shown, listTime, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { useAppState } from '../session'
import { useNow } from '../shell/useNow'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'

type Check = NonNullable<NonNullable<DashboardState['toolkit']>['entries'][number]['check']>

const COLORS = {
  checking: tokens.color.dim,
  ok: tokens.color.live,
  refused: tokens.color.err,
  wrong: tokens.color.err,
  unreachable: tokens.color.warn,
} as const

function textOf(check: Check): string {
  if (check.state === 'ok') return ui('toolkit.check_ok', { count: check.tools ?? 0 })
  const text = ui(`toolkit.check_${check.state}`)
  return check.status === undefined ? text : `${text} (${String(check.status)})`
}

export function ToolkitCheckLine({ check }: { check: Check }): React.JSX.Element {
  const locale = useAppState((s) => s.locale)
  const now = useNow()
  const at = check.state === 'checking' ? '' : ` · ${listTime(locale, check.at, now)}`
  return (
    <View testID="toolkit-check-line" {...data({ state: check.state })} style={styles.line}>
      <Txt testID="toolkit-check-text" style={[styles.text, { color: COLORS[check.state] }]}>
        {shown(`${textOf(check)}${at}`)}
      </Txt>
      {check.hint === undefined ? null : (
        <Txt testID="toolkit-check-hint" style={styles.hint}>
          {ui('toolkit.check_bearer')}
        </Txt>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  line: { gap: 2, marginTop: 4 },
  text: { fontSize: 13, lineHeight: 17.0625, fontWeight: '500' },
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
})
