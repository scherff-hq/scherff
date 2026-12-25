import { StyleSheet, View } from 'react-native'
import { data as shown, fileSize, perform, ui } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { Chip, Dbtn } from './parts'

type Machine = DashboardState['machines'][number]
type Status = NonNullable<Machine['memory']>
type Blocker = Status['blockers'][number] | Status['skillBlockers'][number]

const STATE_KEYS = {
  off: 'memory.state_off',
  joining: 'memory.state_joining',
  synced: 'memory.state_synced',
  conflict: 'memory.state_conflict',
  unreachable: 'memory.state_unreachable',
  blocked: 'memory.state_blocked',
  error: 'memory.state_error',
} as const

const BLOCKED_KEYS = {
  other_remote: 'memory.blocked_other_remote',
  unrelated_history: 'memory.blocked_unrelated_history',
  not_a_folder: 'memory.blocked_not_a_folder',
  foreign_staged: 'memory.blocked_foreign_staged',
  unshared_history: 'memory.blocked_unshared_history',
  unshared_files: 'memory.blocked_unshared_files',
  path_clash: 'memory.blocked_path_clash',
} as const

function stateKey(status: Status) {
  const reason = status.reason
  if (status.state === 'blocked' && reason !== undefined && reason in BLOCKED_KEYS) return BLOCKED_KEYS[reason as keyof typeof BLOCKED_KEYS]
  return STATE_KEYS[status.state]
}

function accountLabel(machine: Machine, blocker: Blocker): string {
  return machine.accounts[blocker.provider]?.find((account) => account.id === blocker.accountId)?.label ?? blocker.accountId
}

function blockerText(machine: Machine, blocker: Blocker): string {
  const size = fileSize(blocker.bytes)
  if (blocker.provider === 'agents') {
    const base = { entry: blocker.entry, size }
    if (blocker.kind === 'dir') return ui('memory.blocker_skill_dir', { ...base, files: blocker.files })
    if (blocker.kind === 'file') return ui('memory.blocker_skill_file', base)
    return ui('memory.blocker_skill_link', { ...base, target: blocker.target ?? '' })
  }
  if (blocker.provider === 'gemini') return ui('memory.blocker_gemini', { size })
  if (blocker.provider === 'codex') return ui('memory.blocker_codex', { size })
  const base = { account: accountLabel(machine, blocker), entry: blocker.entry }
  if (blocker.kind === 'dir') return ui('memory.blocker_dir', { ...base, files: blocker.files, size })
  if (blocker.kind === 'file') return ui('memory.blocker_file', { ...base, size })
  return ui('memory.blocker_link', { ...base, target: blocker.target ?? '' })
}

function reasonText(status: Status): string | undefined {
  const folder = status.folder
  switch (status.reason) {
    case 'other_remote':
      return ui('memory.other_remote', { folder, remote: status.remote ?? '' })
    case 'unrelated_history':
      return ui('memory.unrelated', { folder })
    case 'not_a_folder':
      return ui('memory.not_a_folder', { folder })
    case 'push_failed':
      return ui('memory.push_failed')
    case 'foreign_staged':
      return ui('memory.foreign_staged', { folder })
    case 'unshared_history':
      return ui('memory.unshared_history', { folder })
    case 'unshared_files':
      return ui('memory.unshared_files')
    case 'path_clash':
      return ui('memory.path_clash')
    case 'sync_stalled':
      return ui('memory.sync_stalled', { folder })
    case 'git_missing':
    case undefined:
      return undefined
  }
}

function unreachableText(status: Status): string | undefined {
  const why = status.unreachable
  if (status.state !== 'unreachable' || why === undefined) return undefined
  return ui(`memory.unreachable_${why.kind}`, { user: why.user, detail: why.detail ?? '' })
}

function Blockers({ machine, status }: { machine: Machine; status: Status }): React.JSX.Element | null {
  const session = useSession()
  const blockers: Blocker[] = [...status.blockers, ...status.skillBlockers]
  if (blockers.length === 0) return null
  return (
    <>
      {blockers.map((blocker) => (
        <View key={`${blocker.provider}/${blocker.accountId}/${blocker.entry}`} testID="memory-blocker" style={styles.blocker}>
          <Txt style={styles.note}>{shown(blockerText(machine, blocker))}</Txt>
          {blocker.kind === 'link' ? (
            <Txt testID="memory-link-next" style={styles.note}>
              {ui('memory.blocker_link_next')}
            </Txt>
          ) : (
            <Dbtn
              small
              testID="memory-move-link"
              label={ui('memory.move_link')}
              onPress={() =>
                perform(session, {
                  type: 'memory.moveLink',
                  machineId: machine.id,
                  provider: blocker.provider,
                  accountId: blocker.accountId,
                  entry: blocker.entry,
                })
              }
            />
          )}
        </View>
      ))}
    </>
  )
}

export function MachineRow({ machine, status }: { machine: Machine; status: Status }): React.JSX.Element {
  const session = useSession()
  const reason = reasonText(status)
  const unreachable = unreachableText(status)
  return (
    <View testID="memory-machine" {...data({ id: machine.id })} style={styles.machine}>
      <View style={styles.head}>
        <Txt numberOfLines={1} style={styles.machineName}>
          {shown(machine.name)}
        </Txt>
        <Chip testID="memory-state">{ui(stateKey(status))}</Chip>
      </View>
      {status.access === undefined ? null : (
        <Txt testID="memory-access" style={status.access ? styles.note : styles.warn}>
          {ui(status.access ? 'memory.access_yes' : 'memory.access_no')}
        </Txt>
      )}
      {unreachable === undefined ? null : (
        <Txt testID="memory-unreachable" style={styles.warn}>
          {shown(unreachable)}
        </Txt>
      )}
      {reason === undefined ? null : <Txt style={styles.warn}>{shown(reason)}</Txt>}
      {status.blockedPaths.length === 0 ? null : (
        <Txt testID="memory-blocked-files" style={styles.warn}>
          {shown(ui('memory.files', { paths: status.blockedPaths.join(', ') }))}
        </Txt>
      )}
      {status.state === 'conflict' ? (
        <View testID="memory-conflict" style={styles.conflict}>
          <Txt style={styles.warn}>{ui('memory.conflict_help')}</Txt>
          {status.conflictPaths.length === 0 ? null : (
            <Txt testID="memory-conflict-files" style={styles.warn}>
              {shown(ui('memory.files', { paths: status.conflictPaths.join(', ') }))}
            </Txt>
          )}
        </View>
      ) : null}
      {status.secretPaths.length === 0 ? null : (
        <Txt testID="memory-secrets" style={styles.warn}>
          {shown(ui('memory.secrets', { paths: status.secretPaths.join(', ') }))}
        </Txt>
      )}
      {status.missingShared.length === 0 ? null : (
        <View style={styles.blocker}>
          <Txt testID="memory-missing" style={styles.note}>
            {shown(ui('memory.missing_shared', { paths: status.missingShared.join(', ') }))}
          </Txt>
          <Dbtn small testID="memory-widen" label={ui('memory.widen')} onPress={() => perform(session, { type: 'memory.widen', machineId: machine.id })} />
        </View>
      )}
      <Blockers machine={machine} status={status} />
    </View>
  )
}

const styles = StyleSheet.create({
  machine: { backgroundColor: tokens.color.field, borderRadius: 12, padding: 12, gap: 6, marginTop: 6, maxWidth: 600 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  machineName: { fontWeight: '500', flexShrink: 1, minWidth: 0 },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  blocker: { flexDirection: 'column', alignItems: 'flex-start', gap: 6, marginTop: 4 },
  conflict: { gap: 4 },
})
