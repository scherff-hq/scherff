import { StyleSheet, View } from 'react-native'
import { data as shown, perform, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Dbtn } from './parts'
import { DetailRow } from './rows'

type Machine = DashboardState['machines'][number]
type Panel = NonNullable<DashboardState['toolkit']>
type Status = NonNullable<Machine['toolkit']>

const STATE_KEYS = {
  written: 'toolkit.state_written',
  clash: 'toolkit.state_clash',
  changed: 'toolkit.state_changed',
  missing: 'toolkit.state_missing',
  error: 'toolkit.state_error',
} as const

function accountLabel(machine: Machine, provider: string, accountId: string): string {
  return machine.accounts[provider]?.find((account) => account.id === accountId)?.label ?? accountId
}

function EntryState({ machine, panel, line }: { machine: Machine; panel: Panel; line: Status['entries'][number] }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const name = panel.entries.find((row) => row.entry.id === line.id)?.entry.name ?? line.id
  const written = line.state === 'written'
  const target = { machineId: machine.id, provider: line.provider, accountId: line.accountId }
  return (
    <View testID="toolkit-state" {...data({ id: line.id, state: line.state })} style={styles.line}>
      <View style={styles.head}>
        <Txt numberOfLines={1} style={styles.lineName}>
          {shown(name)}
        </Txt>
        <Txt numberOfLines={1} style={[styles.note, styles.owner]}>
          {shown(`${line.provider} · ${accountLabel(machine, line.provider, line.accountId)}`)}
        </Txt>
        {written ? <Txt style={styles.ok}>{ui(STATE_KEYS[line.state])}</Txt> : null}
      </View>
      {written ? null : <Txt style={styles.warn}>{ui(STATE_KEYS[line.state])}</Txt>}
      {line.detail === undefined ? null : <Txt style={styles.warn}>{shown(line.detail)}</Txt>}
      {line.state === 'clash' || line.state === 'changed' ? (
        <View style={styles.actions}>
          {line.state === 'clash' ? (
            <Dbtn
              small
              testID="toolkit-use-ours"
              label={ui('toolkit.use_ours')}
              onPress={async () => {
                if (!(await confirm(ui('toolkit.use_ours_confirm', { name }), ui('toolkit.use_ours')))) return
                await perform(session, { type: 'toolkit.replace', id: line.id, ...target })
              }}
            />
          ) : null}
          {line.state === 'changed' ? (
            <Dbtn small testID="toolkit-forget" label={ui('toolkit.forget')} onPress={() => perform(session, { type: 'toolkit.forget', name, ...target })} />
          ) : null}
        </View>
      ) : null}
      {line.state === 'changed' ? <Txt style={styles.note}>{ui('toolkit.forget_hint')}</Txt> : null}
    </View>
  )
}

function Found({ machine, found }: { machine: Machine; found: Status['found'][number] }): React.JSX.Element {
  const session = useSession()
  return (
    <View testID="toolkit-found" {...data({ name: found.name })} style={styles.line}>
      <Txt style={styles.lineName}>{shown(`${found.name} · ${found.provider} · ${accountLabel(machine, found.provider, found.accountId)}`)}</Txt>
      <Txt style={styles.note}>{shown(found.url ?? found.command ?? '')}</Txt>
      <View style={styles.actions}>
        <Dbtn
          small
          testID="toolkit-import"
          label={ui('toolkit.add_to_list')}
          onPress={() =>
            perform(session, { type: 'toolkit.import', machineId: machine.id, provider: found.provider, accountId: found.accountId, name: found.name })
          }
        />
      </View>
    </View>
  )
}

export function ToolkitMachine({ machine, panel }: { machine: Machine; panel: Panel }): React.JSX.Element | null {
  const session = useSession()
  const status = machine.toolkit
  if (status === undefined) return null
  const problems = status.entries.filter((line) => line.state !== 'written').length
  const ready = new Set(status.entries.map((line) => line.id)).size
  return (
    <DetailRow
      testID="toolkit-machine"
      extra={{ id: machine.id }}
      title={machine.name}
      note={problems > 0 ? ui('toolkit.problems', { count: problems }) : ui('toolkit.machine_ready', { count: ready })}
      warn={problems > 0}
      startOpen={problems > 0 || status.found.length > 0}
    >
      <Txt testID="toolkit-credential" style={styles.note}>
        {ui(panel.issued.includes(machine.id) ? 'toolkit.credential_issued' : 'toolkit.credential_none')}
      </Txt>
      {status.entries.map((line) => (
        <EntryState key={`${line.id}/${line.provider}/${line.accountId}`} machine={machine} panel={panel} line={line} />
      ))}
      {status.found.length === 0 ? null : <Txt style={styles.note}>{ui('toolkit.found')}</Txt>}
      {status.found.map((found) => (
        <Found key={`${found.provider}/${found.accountId}/${found.name}`} machine={machine} found={found} />
      ))}
      <View style={styles.actions}>
        <Dbtn
          small
          testID="toolkit-rotate"
          label={ui('toolkit.rotate')}
          onPress={() => perform(session, { type: 'toolkit.rotateCredential', machineId: machine.id })}
        />
      </View>
      <Txt style={styles.note}>{ui('toolkit.rotate_hint')}</Txt>
    </DetailRow>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  owner: { flex: 1 },
  ok: { color: tokens.color.live, fontSize: 13, lineHeight: 17.0625, flexShrink: 0 },
  line: { gap: 4, marginTop: 4 },
  lineName: { fontSize: 13, lineHeight: 17.0625, fontWeight: '500', flexShrink: 1, minWidth: 0 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 },
})
