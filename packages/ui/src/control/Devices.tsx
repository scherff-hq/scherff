import { useEffect, useMemo, useReducer } from 'react'
import { StyleSheet, View } from 'react-native'
import { createDevices, data as shown, listTime, ui } from '@scherff/client'
import type { Devices as DevicesModel, DevicesView } from '@scherff/client'
import type { ListedDevice } from '@scherff/client/schemas'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { useNow } from '../shell/useNow'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Bar, Dbtn, None, Remove, Section } from './parts'
import { Qr } from './Qr'

export function useDevicesModel(): { model: DevicesModel; view: DevicesView } {
  const { state, api, schedule } = useSession()
  const model = useMemo(() => createDevices({ state, api, now: Date.now, schedule }), [state, api, schedule])
  const [, refresh] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    const stop = model.subscribe(refresh)
    void model.load()
    return () => {
      stop()
      model.dispose()
    }
  }, [model])
  return { model, view: model.view() }
}

function DeviceRow({ model, device }: { model: DevicesModel; device: ListedDevice }): React.JSX.Element {
  const { toast } = useSession()
  const confirm = useConfirm()
  const locale = useAppState((state) => state.locale)
  const now = useNow()
  return (
    <View testID="device" {...data({ id: device.id })} style={styles.row}>
      <View style={styles.mid}>
        <Txt testID="device-name" style={styles.name}>
          {shown(device.name)}
        </Txt>
        <Txt testID="device-seen" style={styles.dim}>
          {ui('devices.last_seen', { when: listTime(locale, device.lastSeen, now) })}
        </Txt>
      </View>
      <Remove
        testID="device-remove"
        label={ui('devices.remove')}
        onPress={async () => {
          if (!(await confirm(ui('devices.remove_confirm', { device: device.name }), ui('devices.remove')))) return
          if (!(await model.remove(device.id))) toast(ui('devices.remove_failed'))
        }}
      />
    </View>
  )
}

function Pairing({ model, view }: { model: DevicesModel; view: DevicesView }): React.JSX.Element | null {
  const current = view.pairing
  if (current === undefined) return null
  if (current.expired)
    return (
      <View testID="device-pair" style={styles.pair}>
        <Txt testID="device-expired" style={[styles.dim, { color: tokens.color.warn }]}>
          {ui('devices.expired')}
        </Txt>
        <Bar>
          <Dbtn small testID="device-renew" label={ui('devices.renew')} onPress={() => model.startPairing()} />
          <Dbtn
            small
            testID="device-close"
            label={ui('devices.close')}
            onPress={() => {
              model.closePairing()
            }}
          />
        </Bar>
      </View>
    )
  return (
    <View testID="device-pair" style={styles.pair}>
      <Qr text={current.link} label={ui('devices.qr_label')} />
      <Txt testID="device-scan" style={styles.dim}>
        {ui('devices.scan')}
      </Txt>
      <Txt testID="device-time" style={[styles.dim, { fontVariant: ['tabular-nums'] }]}>
        {ui('devices.expires_in', { time: current.clock })}
      </Txt>
      <Bar>
        <Dbtn
          small
          testID="device-close"
          label={ui('devices.close')}
          onPress={() => {
            model.closePairing()
          }}
        />
      </Bar>
    </View>
  )
}

function Connect({ model }: { model: DevicesModel }): React.JSX.Element {
  const session = useSession()
  const phone = session.phone()
  return (
    <Bar style={{ marginTop: 8 }}>
      <Dbtn
        testID={phone ? 'device-this' : 'device-connect'}
        label={ui(phone ? 'devices.connect_this' : 'devices.connect')}
        onPress={async () => {
          if (phone) {
            const link = await model.issueLink()
            if (link === undefined) session.toast(ui('devices.pair_failed'))
            else session.navigate(link)
            return
          }
          await model.startPairing()
          if (model.view().pairFailed) session.toast(ui('devices.pair_failed'))
        }}
      />
    </Bar>
  )
}

export function DevicesSection({ model, view }: { model: DevicesModel; view: DevicesView }): React.JSX.Element {
  const failed = view.devices === undefined && view.failed
  return (
    <Section testID="devices">
      <Txt testID="device-hint" style={[styles.dim, styles.hint]}>
        {ui('devices.hint')}
      </Txt>
      <View style={styles.list}>
        {failed ? <None>{ui('devices.load_failed')}</None> : null}
        {view.devices?.length === 0 ? <None>{ui('devices.empty')}</None> : null}
        {view.devices?.map((device) => (
          <DeviceRow key={device.id} model={model} device={device} />
        ))}
      </View>
      {view.pairing === undefined ? <Connect model={model} /> : <Pairing model={model} view={view} />}
    </Section>
  )
}

const styles = StyleSheet.create({
  list: { flexDirection: 'column' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 10 },
  mid: { flex: 1, minWidth: 0 },
  name: { fontWeight: '500' },
  dim: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  hint: { marginBottom: 8, lineHeight: 18.2 },
  pair: { flexDirection: 'column', alignItems: 'flex-start', gap: 8, marginTop: 10 },
})
