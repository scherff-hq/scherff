import { useCallback, useEffect, useRef, useState } from 'react'
import type { ComponentRef } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import type { TextInputKeyPressEvent } from 'react-native'
import { ApiFailure, data as shown, listTime, perform, select, ui } from '@scherff/client'
import type { ApiClient, Machine } from '@scherff/client'
import { useControl } from '../control/context'
import { useSession } from '../session'
import { ChoiceSkeleton } from '../shell/Skeleton'
import { useNow } from '../shell/useNow'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { AccountChoice, PaidNote, ProviderChoice, useTarget } from './Accounts'
import type { Target } from './Accounts'
import { Choice, Dot, RowButton } from './Choice'
import { Dialog, Field, FootButton, onButton } from './Dialog'
import { OpenRows } from './OpenRow'

export const PAST_LIMIT = 30

type Past = Awaited<ReturnType<ApiClient['pastSessions']>>[number]

interface Entry extends Past {
  folder: string
}

async function load(api: ApiClient, machine: Machine, provider: string | undefined): Promise<Entry[]> {
  const found = await Promise.all(
    machine.favorites.map(async (favorite) => {
      try {
        const past = await api.pastSessions(machine.id, favorite.path, PAST_LIMIT, provider)
        return past.map((session) => ({ ...session, folder: favorite.label }))
      } catch (error) {
        if (!(error instanceof ApiFailure)) throw error
        return []
      }
    }),
  )
  return found.flat().sort((a, b) => b.mtime - a.mtime)
}

function Row({
  entry,
  on,
  onPress,
  now,
  locale,
}: {
  entry: Entry
  on: boolean
  onPress: () => void
  now: number
  locale: Parameters<typeof listTime>[0]
}): React.JSX.Element {
  const ref = useRef<ComponentRef<typeof View>>(null)
  useEffect(() => {
    if (on) (ref.current as unknown as { scrollIntoView?: (options: { block: string }) => void } | null)?.scrollIntoView?.({ block: 'nearest' })
  }, [on])
  return (
    <View ref={ref}>
      <RowButton testID="resume-row" extra={{ id: entry.sessionId }} on={on} onPress={onPress}>
        <Dot on={on} />
        <Txt numberOfLines={1} style={styles.title}>
          {shown(entry.title)}
        </Txt>
        <Txt numberOfLines={1} style={styles.side}>
          {shown(entry.folder)}
        </Txt>
        <Txt numberOfLines={1} style={styles.side}>
          {listTime(locale, entry.mtime, now)}
        </Txt>
      </RowButton>
    </View>
  )
}

function usePast(api: ApiClient, machine: Machine | undefined, provider: string | undefined, reset: () => void): Entry[] | undefined {
  const [loaded, setLoaded] = useState<{ api: ApiClient; machine: Machine; provider: string | undefined; list: Entry[] } | undefined>(undefined)
  useEffect(() => {
    let live = true
    reset()
    if (machine === undefined) return undefined
    void load(api, machine, provider).then((list) => {
      if (live) setLoaded({ api, machine, provider, list })
    })
    return () => {
      live = false
    }
  }, [api, machine, provider, reset])
  if (machine === undefined) return []
  return loaded?.api === api && loaded.machine === machine && loaded.provider === provider ? loaded.list : undefined
}

interface ResumeInput {
  target: Target
  machine: Machine | undefined
  provider: string | undefined
  onClose: () => void
}

function useResume({ target, machine, provider, onClose }: ResumeInput): (entry: Entry) => void {
  const session = useSession()
  const { state } = session
  const { closeSantral } = useControl()
  return (entry) => {
    const live = [...state.conversations.values()].find((item) => item.sessionId === entry.sessionId && item.status === 'open')
    if (live !== undefined && state.dashboard?.sessions.some((item) => item.conversationId === live.id && item.offline !== true) === true) {
      onClose()
      closeSantral()
      select(state, live.id)
      return
    }
    if (machine === undefined) return
    void perform(session, {
      type: 'session.resumePast',
      machineId: machine.id,
      cwd: entry.cwd,
      sessionId: entry.sessionId,
      ...(provider === undefined ? {} : { provider }),
      ...(target.accountId === undefined ? {} : { accountId: target.accountId }),
    }).then((ok) => {
      if (ok) onClose()
    })
  }
}

interface PastListProps {
  entries: Entry[] | undefined
  found: Entry[]
  current: number
  locale: Parameters<typeof listTime>[0]
  resume: (entry: Entry) => void
}

function PastList({ entries, found, current, locale, resume }: PastListProps): React.JSX.Element {
  const now = useNow()
  return (
    <ScrollView testID="rs-list" style={styles.scroll} contentContainerStyle={styles.list} nestedScrollEnabled>
      {entries === undefined ? (
        <ChoiceSkeleton />
      ) : found.length === 0 ? (
        <Txt testID="nd-none" style={styles.none}>
          {ui('resume.none')}
        </Txt>
      ) : (
        found.map((entry, index) => (
          <Row
            key={`${entry.folder}/${entry.cwd}/${entry.sessionId}`}
            entry={entry}
            on={index === current}
            now={now}
            locale={locale}
            onPress={() => {
              resume(entry)
            }}
          />
        ))
      )}
    </ScrollView>
  )
}

function useArrows(count: number, current: number, setAt: (at: number) => void): (raw: TextInputKeyPressEvent) => void {
  return (raw) => {
    const event = raw as unknown as { key?: string; preventDefault: () => void }
    const key = event.key ?? raw.nativeEvent.key
    if (key !== 'ArrowDown' && key !== 'ArrowUp') return
    event.preventDefault()
    setAt(Math.max(0, Math.min(count - 1, current + (key === 'ArrowDown' ? 1 : -1))))
  }
}

function Pickers({ machines, target }: { machines: Machine[]; target: Target }): React.JSX.Element {
  return (
    <>
      <ProviderChoice prefix="rs" target={target} />
      <OpenRows>
        {machines.length > 1 ? (
          <Choice
            id="rs-machine"
            label={ui('new.machine')}
            options={machines.map((entry) => ({ value: entry.id, label: entry.name }))}
            value={target.machineId}
            onChange={target.pickMachine}
          />
        ) : null}
        <AccountChoice prefix="rs" target={target} keepSingle={target.connected} />
      </OpenRows>
      {target.connected ? <PaidNote testID="rs-paid" text={ui('models.paid')} /> : null}
    </>
  )
}

export function ResumeSession({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { state, api } = useSession()
  const [machines] = useState(() => (state.dashboard?.machines ?? []).filter((machine) => machine.online))
  const target = useTarget(machines, machines[0]?.id)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const machine = target.machine
  const provider = machine === undefined ? undefined : target.providerId
  const rewind = useCallback(() => {
    setAt(0)
  }, [])
  const entries = usePast(api, machine, provider, rewind)
  const needle = query.trim().toLocaleLowerCase(state.locale)
  const found = (entries ?? []).filter((entry) => `${entry.title} ${entry.folder}`.toLocaleLowerCase(state.locale).includes(needle))
  const current = Math.min(at, Math.max(found.length - 1, 0))
  const resume = useResume({ target, machine, provider, onClose })
  const press = useArrows(found.length, current, setAt)
  return (
    <Dialog
      testID="resumeses"
      title={ui('resume.title')}
      onClose={onClose}
      width={560}
      onEnter={(el) => {
        if (onButton(el)) return false
        const entry = found[current]
        if (entry !== undefined) resume(entry)
        return true
      }}
      foot={<FootButton testID="rs-cancel" label={ui('new.cancel')} onPress={onClose} />}
    >
      <Pickers machines={machines} target={target} />
      <Field
        testID="rs-search"
        inputMode="search"
        autoFocus
        value={query}
        placeholder={ui('resume.search')}
        onChangeText={(text) => {
          setQuery(text)
          setAt(0)
        }}
        onKeyPress={press}
      />
      <PastList entries={entries} found={found} current={current} locale={state.locale} resume={resume} />
    </Dialog>
  )
}

const styles = StyleSheet.create({
  scroll: { maxHeight: 320, flexGrow: 0 },
  list: { flexDirection: 'column', gap: 2 },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  side: { flexGrow: 0, flexShrink: 0, maxWidth: '35%', color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  none: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, paddingVertical: 9, paddingHorizontal: 10 },
})
