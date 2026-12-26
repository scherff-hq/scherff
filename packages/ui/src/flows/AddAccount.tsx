import { useEffect, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import { data as shown, perform, ui } from '@scherff/client'
import type { Machine } from '@scherff/client'
import { addableProviders, installableProviders, startAddAccount } from '../control/Accounts'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { KeyFields, useKeyForm } from './AddConnection'
import type { KeyForm } from './AddConnection'
import { OwnAgentFields, ownAgentMachines, useOwnAgentForm } from './AddOwnAgent'
import type { OwnAgentForm } from './AddOwnAgent'
import { Choice, Segments } from './Choice'
import { Dialog, FootButton, onButton } from './Dialog'
import { OpenRows } from './OpenRow'
import { useAlive } from './useAlive'

type Kind = 'subscription' | 'api' | 'own'

type Install = 'running' | 'failed' | undefined

function useInstall(machineId: string | undefined, provider: string | undefined, onReady: (machine: Machine, provider: string) => void) {
  const session = useSession()
  const [asked, setAsked] = useState<{ seen: boolean; failed: boolean } | undefined>(undefined)
  const machine = useAppState((state) => state.dashboard?.machines.find((entry) => entry.id === machineId))
  const running = machine?.installing?.includes(provider ?? '') === true
  const ready = machine !== undefined && addableProviders(machine).some((entry) => entry.id === provider)
  const ended = useRef(false)
  if (asked !== undefined && !asked.failed && !ready && running !== asked.seen) setAsked({ seen: true, failed: !running })
  useEffect(() => {
    if (asked === undefined || asked.failed || ended.current) return
    if (!ready || provider === undefined) return
    ended.current = true
    onReady(machine, provider)
  }, [asked, machine, onReady, provider, ready])
  const start = async (): Promise<void> => {
    if (machine === undefined || provider === undefined) return
    setAsked({ seen: false, failed: false })
    if (!(await perform(session, { type: 'provider.install', machineId: machine.id, provider }))) setAsked(undefined)
  }
  const state: Install = asked === undefined ? undefined : asked.failed ? 'failed' : 'running'
  return { state, start }
}

const offeredBy = (machine: Machine): { id: string; label: string }[] => [...addableProviders(machine), ...installableProviders(machine)]

function useSubscription(onClose: () => void) {
  const session = useSession()
  const [machines] = useState(() => (session.state.dashboard?.machines ?? []).filter((machine) => offeredBy(machine).length > 0))
  const [picked, setPicked] = useState<string | undefined>(machines.length === 1 ? machines[0]?.id : undefined)
  const [provider, setProvider] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const alive = useAlive()
  const machine = machines.find((entry) => entry.id === picked)
  const providers = machine === undefined ? [] : offeredBy(machine)
  const providerId = providers.some((entry) => entry.id === provider) ? provider : providers[0]?.id
  const missing = machine === undefined ? undefined : installableProviders(machine).find((entry) => entry.id === providerId)
  const login = async (on: Machine, id: string): Promise<void> => {
    setBusy(true)
    await startAddAccount(session, on, id)
    if (!alive.current) return
    setBusy(false)
    onClose()
  }
  const install = useInstall(picked, providerId, (on, id) => void login(on, id))
  const locked = install.state === 'running'
  const ready = machine !== undefined && providerId !== undefined && !locked
  const go = async (): Promise<void> => {
    if (!ready || busy) return
    await (missing === undefined ? login(machine, providerId) : install.start())
  }
  const unlocked =
    (change: (value: string) => void) =>
    (value: string): void => {
      if (!locked) change(value)
    }
  return {
    machines,
    machine,
    picked,
    pick: unlocked(setPicked),
    providers,
    providerId,
    pickProvider: unlocked(setProvider),
    missing,
    install: install.state,
    ready,
    busy: busy || locked,
    go,
  }
}

type Subscription = ReturnType<typeof useSubscription>

function InstallNote({ subscription }: { subscription: Subscription }): React.JSX.Element | null {
  const { missing, machine, install } = subscription
  if (missing === undefined || machine === undefined) return null
  const params = { provider: missing.label, machine: machine.name }
  return (
    <Txt testID="aa-install" style={[styles.hint, install === 'failed' && styles.failed]}>
      {install === 'failed'
        ? ui('models.install_failed', { provider: missing.label })
        : ui(install === 'running' ? 'models.installing' : 'models.install_first', params)}
    </Txt>
  )
}

function SubscriptionFields({ subscription }: { subscription: Subscription }): React.JSX.Element {
  if (subscription.machines.length === 0)
    return (
      <Txt testID="aa-none" style={styles.hint}>
        {ui('models.no_login_machine')}
      </Txt>
    )
  return (
    <OpenRows>
      <Choice
        id="aa-machine"
        label={ui('new.machine')}
        options={subscription.machines.map((machine) => ({ value: machine.id, label: shown(machine.name) }))}
        value={subscription.picked ?? ''}
        onChange={subscription.pick}
      />
      {subscription.providers.length < 2 ? null : (
        <Segments
          id="aa-provider"
          label={ui('new.provider')}
          options={subscription.providers.map((entry) => ({ value: entry.id, label: entry.label }))}
          value={subscription.providerId ?? ''}
          onChange={subscription.pickProvider}
        />
      )}
      <InstallNote subscription={subscription} />
    </OpenRows>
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
      {withKeys || withOwn ? (
        <Segments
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
        />
      ) : null}
      {kind === 'api' ? <KeyFields form={form} /> : null}
      {kind === 'own' ? <OwnAgentFields form={own} /> : null}
      {kind === 'subscription' ? <SubscriptionFields subscription={subscription} /> : null}
    </Dialog>
  )
}

const styles = StyleSheet.create({
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  failed: { color: tokens.color.err },
})
