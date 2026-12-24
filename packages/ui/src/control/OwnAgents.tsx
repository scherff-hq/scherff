import { StyleSheet, View } from 'react-native'
import { data as shown, perform, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Dot, RowButton } from '../flows/Choice'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Remove, Section } from './parts'

type Machine = DashboardState['machines'][number]
type OwnAgent = NonNullable<Machine['ownAgents']>[number]

function AgentRow({ machine, agent }: { machine: Machine; agent: OwnAgent }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const target = { machineId: machine.id, provider: agent.id }
  const chosen = agent.modes.find((mode) => mode.id === agent.mode)
  return (
    <View testID="own-agent" {...data({ id: agent.id, machine: machine.id })} style={styles.row}>
      <View style={styles.head}>
        <Txt testID="own-agent-label" numberOfLines={1} style={styles.label}>
          {shown(`${agent.label} · ${machine.name}`)}
        </Txt>
        <Remove
          testID="own-agent-remove"
          label={ui('own.remove')}
          onPress={async () => {
            if (!(await confirm(ui('own.remove_confirm', { name: agent.label, machine: machine.name }), ui('own.remove')))) return
            await perform(session, { type: 'ownAgent.remove', ...target, confirm: true })
          }}
        />
      </View>
      <Txt style={styles.note}>{ui('own.mode')}</Txt>
      <View style={styles.modes}>
        {agent.modes.map((mode) => (
          <RowButton
            key={mode.id}
            testID="own-agent-mode"
            extra={{ id: mode.id }}
            on={mode.id === agent.mode}
            chip
            onPress={() => {
              void perform(session, { type: 'ownAgent.setMode', ...target, mode: mode.id })
            }}
          >
            <Dot on={mode.id === agent.mode} />
            <Txt numberOfLines={1}>{shown(mode.name)}</Txt>
          </RowButton>
        ))}
      </View>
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
  row: { flexDirection: 'column', gap: 6, paddingTop: 8, paddingBottom: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  label: { fontWeight: '500', minWidth: 0, flexShrink: 1 },
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, minWidth: 0 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  warn: { color: tokens.color.err, fontSize: 13, lineHeight: 17.0625 },
})
