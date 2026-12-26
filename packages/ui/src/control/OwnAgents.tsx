import { StyleSheet, View } from 'react-native'
import { data as shown, perform, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Choice } from '../flows/Choice'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dbtn, Section } from './parts'
import { Actions, More, Tag, useMore } from './rows'

type Machine = DashboardState['machines'][number]
type OwnAgent = NonNullable<Machine['ownAgents']>[number]

function AgentRow({ machine, agent }: { machine: Machine; agent: OwnAgent }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const target = { machineId: machine.id, provider: agent.id }
  const more = useMore()
  const chosen = agent.modes.find((mode) => mode.id === agent.mode)
  return (
    <View testID="own-agent" {...data({ id: agent.id, machine: machine.id })} style={styles.row}>
      <View style={styles.head}>
        <Txt testID="own-agent-label" numberOfLines={1} style={styles.label}>
          {shown(agent.label)}
        </Txt>
        <Tag>{shown(machine.name)}</Tag>
        <View style={styles.space} />
        <More name={agent.label} open={more.open} onPress={more.toggle} />
      </View>
      {more.open ? (
        <Actions>
          <Dbtn
            small
            danger
            testID="own-agent-remove"
            label={ui('own.remove')}
            onPress={async () => {
              if (!(await confirm(ui('own.remove_confirm', { name: agent.label, machine: machine.name }), ui('own.remove')))) return
              await perform(session, { type: 'ownAgent.remove', ...target, confirm: true })
            }}
          />
        </Actions>
      ) : null}
      <Choice
        id="own-agent-mode"
        label={ui('own.mode')}
        options={agent.modes.map((mode) => ({ value: mode.id, label: mode.name }))}
        value={agent.mode ?? ''}
        onChange={(mode) => {
          void perform(session, { type: 'ownAgent.setMode', ...target, mode })
        }}
      />
      {chosen === undefined ? (
        <Txt testID="own-agent-mode-missing" style={styles.warn}>
          {ui('own.mode_missing')}
        </Txt>
      ) : chosen.description === undefined ? null : (
        <Txt testID="own-agent-mode-text" style={styles.note}>
          {shown(chosen.description)}
        </Txt>
      )}
    </View>
  )
}

export function OwnAgents({ dashboard }: { dashboard: DashboardState }): React.JSX.Element | null {
  const rows = dashboard.machines.flatMap((machine) => (machine.ownAgents ?? []).map((agent) => ({ machine, agent })))
  if (rows.length === 0) return null
  return (
    <Section title={ui('own.section')} testID="own-agents">
      {rows.map(({ machine, agent }) => (
        <AgentRow key={`${machine.id}/${agent.id}`} machine={machine} agent={agent} />
      ))}
    </Section>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'column', paddingTop: 6, paddingBottom: 8, borderTopWidth: 1, borderTopColor: tokens.color.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  label: { fontWeight: '500', minWidth: 0, flexShrink: 1 },
  space: { flexGrow: 1 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  warn: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
