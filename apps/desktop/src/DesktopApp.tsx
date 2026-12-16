import type { Fetcher } from './fetch'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { setUiLocale } from '@scherff/client'
import type { KeyValue } from '@scherff/ui'
import { ScherffApp, popoutTarget } from '@scherff/ui'
import { clearCredentials, loadCredentials, saveCredentials } from './credentials'
import type { Credentials, Secrets } from './credentials'
import { revocableFetch } from './fetch'
import { desktopHost } from './host'
import { parsePairInput } from './link'
import type { PairTarget } from './link'
import { PairConfirm } from './PairConfirm'
import { PairScreen } from './PairScreen'
import { UpdateBanner } from './UpdateBanner'
import type { Updates } from './updates'
import { bearerSocketFactory } from './socket'
import type { Connect } from './socket'

export interface DesktopEnv {
  store: KeyValue
  secrets: Secrets
  onPairLink: (listener: (link: string) => void) => () => void
  fetcher: Fetcher
  updates: Updates
  connect: Connect
  openUrl: (url: string) => void
  popOut: (sessionId: string) => void
  closeWindow: () => void
  deviceName: () => Promise<string>
  appVersion: string
  language: string
}

type Phase = { kind: 'loading' } | { kind: 'pair'; revoked: boolean } | { kind: 'app'; credentials: Credentials }

function useStartupUpdateCheck(env: DesktopEnv, origin: string, popped: boolean): void {
  useEffect(() => {
    if (popped) return
    env.updates.check(origin).catch((error: unknown) => {
      console.error('update check failed', error)
    })
  }, [env, origin, popped])
}

function Paired({
  env,
  credentials,
  onRevoked,
  popped,
}: {
  env: DesktopEnv
  credentials: Credentials
  onRevoked: () => void
  popped: boolean
}): React.JSX.Element {
  useStartupUpdateCheck(env, credentials.origin, popped)
  const host = useMemo(
    () =>
      desktopHost({
        store: env.store,
        credentials,
        openUrl: env.openUrl,
        popOut: env.popOut,
        closeWindow: env.closeWindow,
        socketFactory: bearerSocketFactory(env.connect, credentials.token),
        fetcher: env.fetcher,
        checkForUpdates: () => env.updates.check(credentials.origin),
      }),
    [env, credentials],
  )
  const deps = useMemo(() => ({ fetch: revocableFetch(env.fetcher, onRevoked), language: env.language }), [env, onRevoked])
  return <ScherffApp deps={deps} host={host} />
}

function useLinks(env: DesktopEnv, popped: boolean, onTarget: (target: PairTarget) => void): void {
  useEffect(
    () =>
      popped
        ? undefined
        : env.onPairLink((link) => {
            const target = parsePairInput(link)
            if (target !== undefined) onTarget(target)
          }),
    [env, popped, onTarget],
  )
}

function useCloseWhen(env: DesktopEnv, close: boolean): void {
  useEffect(() => {
    if (close) env.closeWindow()
  }, [env, close])
}

export function DesktopApp({ env }: { env: DesktopEnv }): React.JSX.Element | null {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [pending, setPending] = useState<PairTarget | undefined>(undefined)
  const [name, setName] = useState('')
  useEffect(() => {
    setUiLocale(env.language.toLowerCase().startsWith('tr') ? 'tr' : 'en')
    void Promise.all([loadCredentials(env.store, env.secrets), env.deviceName()]).then(([credentials, device]) => {
      setName(device)
      setPhase(credentials === undefined ? { kind: 'pair', revoked: false } : { kind: 'app', credentials })
    })
  }, [env])
  const popped = popoutTarget(location.search) !== undefined
  useLinks(env, popped, setPending)
  const orphan = popped && phase.kind === 'pair'
  useCloseWhen(env, orphan)
  const revoked = useCallback(() => {
    void clearCredentials(env.store, env.secrets).then(() => {
      setPhase({ kind: 'pair', revoked: true })
    })
  }, [env])
  const paired = useCallback(
    (origin: string, token: string) => {
      const credentials = { origin, token }
      void saveCredentials(env.store, env.secrets, credentials).then(() => {
        setPending(undefined)
        setPhase({ kind: 'app', credentials })
      })
    },
    [env],
  )
  if (phase.kind === 'loading' || orphan) return null
  const confirm =
    pending === undefined ? null : (
      <PairConfirm
        appVersion={env.appVersion}
        current={phase.kind === 'app' ? phase.credentials.origin : undefined}
        deviceName={name}
        fetcher={env.fetcher}
        onCancel={() => {
          setPending(undefined)
        }}
        onPaired={paired}
        target={pending}
      />
    )
  const screen =
    phase.kind === 'app' ? (
      <Paired credentials={phase.credentials} env={env} onRevoked={revoked} popped={popped} />
    ) : (
      <PairScreen appVersion={env.appVersion} deviceName={name} fetcher={env.fetcher} onPaired={paired} revoked={phase.revoked} />
    )
  return (
    <>
      {screen}
      {confirm}
      {popped ? null : <UpdateBanner updates={env.updates} />}
    </>
  )
}
