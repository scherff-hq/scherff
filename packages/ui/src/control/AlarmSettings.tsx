import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { limitsPatch, limitText, perform, ui } from '@scherff/client'
import type { AlarmLimits } from '@scherff/client/schemas'
import { ALARM_LIMIT_KEYS } from '@scherff/sdk/browser'
import { Field } from '../flows/Dialog'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dbtn, Section } from './parts'

export interface AlarmSettingsData {
  defaults: AlarmLimits
  effective: AlarmLimits
}

type LimitKey = (typeof ALARM_LIMIT_KEYS)[number]

function Limit({
  name,
  settings,
  value,
  edit,
  reset,
}: {
  name: LimitKey
  settings: AlarmSettingsData
  value: string
  edit: (value: string) => void
  reset: () => Promise<unknown>
}): React.JSX.Element {
  return (
    <View testID="alarm-limit-row" {...data({ key: name })} style={styles.limit}>
      <View style={styles.label}>
        <Txt style={styles.name}>{ui(`alarms.limit_${name}`)}</Txt>
        <Txt style={styles.dim}>
          {ui('alarms.settings_default', { value: settings.defaults[name] === null ? ui('alarms.keep_forever') : limitText(settings.defaults[name]) })}
        </Txt>
      </View>
      <View style={styles.edit}>
        <Field
          testID="alarm-limit"
          {...data({ key: name })}
          inputMode="numeric"
          value={value}
          onChangeText={edit}
          {...(name === 'runsDays' ? { placeholder: String(ui('alarms.keep_forever')) } : {})}
          style={styles.field}
        />
        {settings.effective[name] === settings.defaults[name] ? null : (
          <Dbtn small testID="alarm-limit-reset" label={ui('alarms.settings_reset')} onPress={reset} style={styles.reset} />
        )}
      </View>
    </View>
  )
}

export function AlarmSettings({ settings }: { settings: AlarmSettingsData }): React.JSX.Element {
  const session = useSession()
  const [edited, setEdited] = useState<Record<string, string>>({})
  const [invalid, setInvalid] = useState<LimitKey | undefined>(undefined)
  const save = async (): Promise<void> => {
    if ('field' in patch) {
      setInvalid(patch.field as LimitKey)
      return
    }
    setInvalid(undefined)
    if (await perform(session, { type: 'alarm.settings', patch })) setEdited({})
  }
  const patch = limitsPatch(settings.effective, edited)
  const changed = 'field' in patch || Object.keys(patch).length > 0
  const reset = async (name: LimitKey): Promise<void> => {
    setInvalid(undefined)
    if (await perform(session, { type: 'alarm.settings', patch: { [name]: null } }))
      setEdited((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== name)))
  }
  return (
    <Section title={ui('alarms.settings')} testID="alarm-settings">
      <View style={styles.list}>
        {ALARM_LIMIT_KEYS.map((name) => (
          <Limit
            key={name}
            name={name}
            settings={settings}
            value={edited[name] ?? limitText(settings.effective[name])}
            edit={(value) => {
              setEdited((current) => ({ ...current, [name]: value }))
            }}
            reset={() => reset(name)}
          />
        ))}
      </View>
      {invalid === undefined ? null : (
        <Txt testID="alarm-settings-error" role="alert" style={styles.error}>
          {ui('alarms.settings_invalid', { field: ui(`alarms.limit_${invalid}`) })}
        </Txt>
      )}
      <View style={styles.foot}>
        <Dbtn
          small
          testID="alarm-settings-save"
          label={ui('alarms.settings_save')}
          disabled={!changed}
          onPress={save}
          style={changed ? styles.primary : undefined}
        />
      </View>
    </Section>
  )
}

const styles = StyleSheet.create({
  list: { flexDirection: 'column', gap: 8, maxWidth: 600 },
  limit: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 4 },
  label: { flex: 1, minWidth: 0 },
  name: { fontWeight: '500' },
  dim: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  edit: { flexDirection: 'column', gap: 6, width: 140, flexShrink: 0 },
  field: { width: '100%' },
  reset: { width: '100%' },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375, marginTop: 8, maxWidth: 600 },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10, maxWidth: 600 },
  primary: { backgroundColor: tokens.color.accent },
})
