import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { data as shown, ui } from '@scherff/client'
import { addableProviders, startAddAccount } from '../control/Accounts'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { KeyFields, useKeyForm } from './AddConnection'
import type { KeyForm } from './AddConnection'
import { OwnAgentFields, ownAgentMachines, useOwnAgentForm } from './AddOwnAgent'
import type { OwnAgentForm } from './AddOwnAgent'
import { Choice } from './Choice'
import { Dialog, FootButton, onButton } from './Dialog'
import { useAlive } from './useAlive'

type Kind = 'subscription' | 'api' | 'own'

function useSubscription(onClose: () => void) {
  const session = useSession()
  const [machines] = useState(() => (session.state.dashboard?.machines ?? []).filter((machine) => addableProviders(machine).length > 0))
  const [picked, setPicked] = useState<string | undefined>(machines.length === 1 ? machines[0]?.id : undefined)
  const [provider, setProvider] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const alive = useAlive()
  const machine = machines.find((entry) => entry.id === picked)
  const providers = machine === undefined ? [] : addableProviders(machine)
  const providerId = providers.some((entry) => entry.id === provider) ? provider : providers[0]?.id
  const ready = machine !== undefined && providerId !== undefined
  const go = async (): Promise<void> => {
    if (!ready || busy) return
    setBusy(true)
    await startAddAccount(session, machine, providerId)
    if (!alive.current) return
    setBusy(false)
    onClose()
  }
  return { machines, picked, pick: setPicked, providers, providerId, pickProvider: setProvider, ready, busy, go }
}

type Subscription = ReturnType<typeof useSubscription>

function SubscriptionFields({ subscription }: { subscription: Subscription }): React.JSX.Element {
  if (subscription.machines.length === 0)
    return (
      <Txt testID="aa-none" style={styles.hint}>
        {ui('models.no_login_machine')}
      </Txt>
    )
  return (
    <>
      <Choice
        id="aa-machine"
        label={ui('new.machine')}
        options={subscription.machines.map((machine) => ({ value: machine.id, label: shown(machine.name) }))}
        value={subscription.picked ?? ''}
        onChange={subscription.pick}
      />
      <Choice
        id="aa-provider"
        label={ui('new.provider')}
        options={subscription.providers.map((entry) => ({ value: entry.id, label: entry.label }))}
        value={subscription.providerId ?? ''}
        onChange={subscription.pickProvider}
        hidden={subscription.providers.length < 2}
      />
    </>
  )
}

function Foot({
  form,
  subscription,
  onClose,
}: {
  form: KeyForm | OwnAgentForm | undefined
  subscription: Subscription
  onClose: () => void
}): React.JSX.Element {
  return (
    <>
      <FootButton testID="aa-cancel" label={ui('new.cancel')} onPress={onClose} />
      {form !== undefined ? (
        <FootButton
          testID="ac-save"
          label={ui('models.save')}
          onPress={() => {
            void form.save()
          }}
          primary
          disabled={!form.ready}
          busy={form.busy}
        />
      ) : subscription.machines.length === 0 ? null : (
        <FootButton
          testID="aa-continue"
          label={ui('models.continue')}
          onPress={() => {
            void subscription.go()
          }}
          primary
          disabled={!subscription.ready}
          busy={subscription.busy}
        />
      )}
    </>
  )
}

export function AddAccount({ onClose }: { onClose: () => void }): React.JSX.Element {
  const session = useSession()
  const [withKeys] = useState(() => session.state.dashboard?.connections !== undefined)
  const [withOwn] = useState(() => ownAgentMachines(session.state.dashboard).length > 0)
  const [kind, setKind] = useState<Kind>('subscription')
  const subscription = useSubscription(onClose)
  const form = useKeyForm(onClose)
  const own = useOwnAgentForm(onClose)
  const saved = kind === 'api' ? form : kind === 'own' ? own : undefined
  return (
    <Dialog
      testID="addaccount"
      title={ui('models.add_account')}
      onClose={onClose}
      focusLayer
      onEnter={(el) => {
        if (onButton(el)) return false
        void (saved === undefined ? subscription.go() : saved.save())
        return true
      }}
      foot={<Foot form={saved} subscription={subscription} onClose={onClose} />}
    >
      <Choice
        id="aa-type"
        label={ui('models.form_account_type')}
        options={[
          { value: 'subscription', label: ui('models.type_subscription') },
          ...(withKeys ? [{ value: 'api', label: ui('models.type_api') }] : []),
          ...(withOwn ? [{ value: 'own', label: ui('own.type') }] : []),
        ]}
        value={kind}
        onChange={(value) => {
          setKind(value as Kind)
        }}
        hidden={!withKeys && !withOwn}
      />
      {kind === 'api' ? <KeyFields form={form} /> : null}
      {kind === 'own' ? <OwnAgentFields form={own} /> : null}
      {kind === 'subscription' ? <SubscriptionFields subscription={subscription} /> : null}
    </Dialog>
  )
}

const styles = StyleSheet.create({
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
})
