import { useEffect, useRef } from 'react'
import type { ComponentRef } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { formatDuration } from '@scherff/sdk/browser'
import { sessionLinks, ui } from '@scherff/client'
import type { SubagentSnapshot } from '@scherff/client'
import { compact, useLayout } from '../layout'
import { AskProvider } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { sheetStyles } from '../ui/sheet'
import { framePadding } from '../ui/edges'
import { useSafeInsets } from '../ui/safe'
import { useBack } from '../ui/useBack'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { anywhere } from '../chat/text-styles'
import { Alarms } from './Alarms'
import { useControl } from './context'
import { frameStyles } from './Dashboard'
import { Jobs } from './Jobs'
import { Foldable, None, Section, listStyles } from './parts'
import { Close, santralStyles, useSheetClose } from './Santral'

const NARROW_MAX = 760

type Agent = SubagentSnapshot['running'][number]

function AgentRow({ agent, ms, state }: { agent: Agent; ms: number; state: 'running' | 'finished' }): React.JSX.Element {
  const locale = useAppState((value) => value.locale)
  const detail = [agent.agentType, agent.model, agent.tool, formatDuration(ms, locale)].filter((part) => part !== undefined && part !== '').join(' · ')
  return (
    <View testID="agent" {...data({ state })} style={listStyles.row}>
      <Txt style={[listStyles.title, anywhere]}>{agent.description}</Txt>
      <Txt testID="agent-state" style={styles.state}>
        {ui(`jobs.state_${state}`)}
      </Txt>
      {state === 'running' && agent.activity ? (
        <Txt testID="agent-activity" style={[styles.activity, anywhere]}>
          {agent.activity}
        </Txt>
      ) : null}
      <Txt style={styles.dim}>{detail}</Txt>
    </View>
  )
}

function AgentGroup({ snapshot, state }: { snapshot: SubagentSnapshot; state: 'running' | 'finished' }): React.JSX.Element | null {
  const agents = snapshot[state]
  if (agents.length === 0) return null
  return (
    <View testID="agent-section" {...data({ section: state })}>
      <Foldable testID="agent-fold" kind="section" title={`${ui(`session.agents_${state}`)} (${String(agents.length)})`} defaultOpen={state === 'running'}>
        {agents.map((agent) => (
          <AgentRow
            key={`${state}${agent.description}${String(agent.startedAt)}`}
            agent={agent}
            state={state}
            ms={state === 'running' ? snapshot.now - agent.startedAt : agent.lastActivityAt - agent.startedAt}
          />
        ))}
      </Foldable>
    </View>
  )
}

function Agents({ snapshot }: { snapshot: SubagentSnapshot | undefined }): React.JSX.Element {
  if (snapshot === undefined || (snapshot.running.length === 0 && snapshot.finished.length === 0))
    return (
      <Section testID="session-agents" title={ui('session.agents')}>
        <None>{ui('subagents.none')}</None>
      </Section>
    )
  return (
    <View testID="session-agents" style={listStyles.page}>
      <AgentGroup snapshot={snapshot} state="running" />
      <AgentGroup snapshot={snapshot} state="finished" />
    </View>
  )
}

export function useSubagents(id: string, enabled: boolean): void {
  const { api } = useSession()
  const { setAgents } = useControl().sessionSheet
  useEffect(() => {
    if (!enabled) return
    let live = true
    api
      .intent({ type: 'perform', action: { type: 'session.subagents', conversationId: id, quiet: true } })
      .then((result) => {
        if (live && result.ok && result.subagents !== undefined) setAgents(id, result.subagents)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [api, id, enabled, setAgents])
}

function Body({ id }: { id: string }): React.JSX.Element {
  const { sessionSheet } = useControl()
  const narrow = compact(useLayout(), NARROW_MAX)
  const dashboard = useAppState((state) => state.dashboard)
  const conversations = useAppState((state) => state.conversations)
  const entry = dashboard?.sessions.find((item) => item.conversationId === id)
  const agents = entry?.capabilities.subagents === true
  useSubagents(id, agents)
  if (dashboard === undefined) return <View />
  const links = sessionLinks(dashboard, conversations, id)
  const scoped = { ...dashboard, jobs: links.jobs, alarms: links.alarms }
  return (
    <View testID="session-sheet-body" style={[frameStyles.control, narrow && frameStyles.narrow]}>
      <Jobs dashboard={scoped} scoped />
      <Alarms dashboard={scoped} scoped />
      {agents ? <Agents snapshot={sessionSheet.agents[id]} /> : null}
    </View>
  )
}

function Sheet({ id }: { id: string }): React.JSX.Element {
  const { sessionSheet } = useControl()
  const narrow = compact(useLayout(), NARROW_MAX)
  const safe = useSafeInsets()
  const modal = useRef<ComponentRef<typeof View>>(null)
  const current = useAppState((state) => state.current)
  const { close } = sessionSheet
  const { backdropClose, keys } = useSheetClose(close, modal)
  useBack(true, close)
  useEffect(() => {
    ;(modal.current as unknown as { focus?: () => void } | null)?.focus?.()
  }, [])
  useEffect(() => {
    if (current !== id) close()
  }, [current, id, close])
  return (
    <View
      ref={modal}
      testID="session-sheet"
      role="dialog"
      tabIndex={-1}
      {...keys}
      style={[sheet.layer, narrow && sheet.layerNarrow, narrow && { ...framePadding(safe), paddingBottom: safe.bottom }]}
    >
      <Pressable testID="session-sheet-backdrop" aria-hidden {...backdropClose} style={sheet.backdrop} />
      <View style={[sheet.sheet, narrow && sheet.sheetNarrow]}>
        <ScrollView stickyHeaderIndices={[0]} style={santralStyles.scroll} contentContainerStyle={santralStyles.content}>
          <View style={santralStyles.head}>
            <Txt role="heading" aria-level={2} style={[santralStyles.title, santralStyles.titleGrow]}>
              {ui('session.title')}
            </Txt>
            <Close onPress={close} />
          </View>
          <AskProvider>
            <Body id={id} />
          </AskProvider>
        </ScrollView>
      </View>
    </View>
  )
}

export function SessionSheet(): React.JSX.Element | null {
  const { id } = useControl().sessionSheet
  return id === undefined ? null : <Sheet id={id} />
}

const sheet = sheetStyles(1000)

const styles = StyleSheet.create({
  dim: { color: tokens.color.dim, fontSize: 12, lineHeight: 16 },
  activity: { color: tokens.color.text, fontSize: 12, lineHeight: 16 },
  state: { fontSize: 12, lineHeight: 16, color: tokens.color.live },
})
