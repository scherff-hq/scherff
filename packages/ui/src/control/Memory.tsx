import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { memoryDraftOf, memorySettingsOf, perform, ui } from '@scherff/client'
import type { MemoryDraft, MemoryField } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Field } from '../flows/Dialog'
import { OpenRow, useOpenRow } from '../flows/OpenRow'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { MachineRow } from './MemoryMachines'
import { Dbtn, Section } from './parts'
import { SegmentRow, SwitchRow } from './rows'

type Panel = NonNullable<DashboardState['memory']>

const FIELD_LABELS = {
  thresholdTokens: 'memory.threshold',
  subagentThresholdTokens: 'memory.subagent_threshold',
  helloSeconds: 'memory.hello_timeout',
} as const

type NumberField = keyof typeof FIELD_LABELS

const NUMBER_FIELDS: NumberField[] = ['thresholdTokens', 'subagentThresholdTokens', 'helloSeconds']

const FIELD_IDS: Record<NumberField, string> = {
  thresholdTokens: 'memory-threshold',
  subagentThresholdTokens: 'memory-subagent-threshold',
  helloSeconds: 'memory-hello-timeout',
}

function NumberRow({ name, value, edit }: { name: NumberField; value: string; edit: (value: string) => void }): React.JSX.Element {
  return (
    <View style={styles.limit}>
      <Txt style={styles.limitName}>{ui(FIELD_LABELS[name])}</Txt>
      <Field testID={FIELD_IDS[name]} inputMode="numeric" value={value} onChangeText={edit} style={styles.field} />
    </View>
  )
}

interface DraftProps {
  draft: MemoryDraft
  change: (patch: Partial<MemoryDraft>) => void
}

function Advanced({ draft, change }: DraftProps): React.JSX.Element {
  const { open, toggle } = useOpenRow('memory-advanced', false)
  return (
    <OpenRow id="memory-advanced" label={ui('memory.advanced')} value={ui('memory.advanced_note')} faint open={open} onToggle={toggle}>
      {NUMBER_FIELDS.map((name) => (
        <NumberRow
          key={name}
          name={name}
          value={draft[name]}
          edit={(value) => {
            change({ [name]: value })
          }}
        />
      ))}
    </OpenRow>
  )
}

function Source({ draft, change, hubUsable, hubRetired }: DraftProps & { hubUsable: boolean; hubRetired: boolean }): React.JSX.Element {
  const hint = draft.source === 'hub' ? ui('memory.source_hub_hint') : draft.source === 'git' ? ui('memory.source_git_hint') : undefined
  return (
    <View>
      <SegmentRow
        testID="memory-source"
        label={ui('memory.source')}
        options={[
          { value: 'hub', label: ui('memory.source_hub'), disabled: !hubUsable },
          { value: 'git', label: ui('memory.source_git') },
          { value: 'off', label: ui('memory.source_off') },
        ]}
        value={draft.source}
        onChange={(source) => {
          change({ source: source as MemoryDraft['source'] })
          return Promise.resolve()
        }}
      />
      {hint === undefined ? null : <Txt style={styles.hint}>{hint}</Txt>}
      {hubUsable ? null : (
        <Txt testID="memory-hub-off" style={styles.hint}>
          {ui(hubRetired ? 'memory.hub_retired' : 'memory.source_hub_disabled')}
        </Txt>
      )}
      {draft.source === 'git' ? (
        <Field
          testID="memory-url"
          value={draft.url}
          onChangeText={(url) => {
            change({ url })
          }}
          autoCapitalize="none"
          placeholder="git@example.com:me/memory.git"
          style={styles.url}
        />
      ) : null}
    </View>
  )
}

function Switches({ draft, change }: DraftProps): React.JSX.Element {
  return (
    <>
      <SwitchRow
        testID="memory-rules"
        on={draft.rules}
        label={ui('memory.rules')}
        hint={ui('memory.rules_hint')}
        onPress={() => {
          change({ rules: !draft.rules })
        }}
      />
      <SwitchRow
        testID="memory-jobs"
        on={draft.jobs}
        label={ui('memory.jobs')}
        hint={ui('memory.jobs_hint')}
        disabled={!draft.rules}
        onPress={() => {
          change({ jobs: !draft.jobs })
        }}
      />
      <SwitchRow
        testID="memory-skills"
        on={draft.skills}
        label={ui('memory.skills')}
        hint={ui('memory.skills_hint')}
        disabled={draft.source === 'off'}
        onPress={() => {
          change({ skills: !draft.skills })
        }}
      />
    </>
  )
}

function initialDraft(panel: Panel): MemoryDraft {
  const draft = memoryDraftOf(panel.saved ?? panel.defaults)
  return draft.source === 'hub' && !(panel.hubGit && !panel.hubRetired) ? { ...draft, source: 'off' } : draft
}

function Form({ panel }: { panel: Panel }): React.JSX.Element {
  const session = useSession()
  const [draft, setDraft] = useState<MemoryDraft>(() => initialDraft(panel))
  const [invalid, setInvalid] = useState<MemoryField | undefined>(undefined)
  const change = (patch: Partial<MemoryDraft>): void => {
    setDraft((now) => ({ ...now, ...patch }))
  }
  const save = async (): Promise<void> => {
    const settings = memorySettingsOf(draft)
    if ('field' in settings) {
      setInvalid(settings.field)
      return
    }
    setInvalid(undefined)
    await perform(session, { type: 'memory.save', settings })
  }
  return (
    <>
      <Txt testID="memory-intro" style={styles.intro}>
        {ui('memory.intro')}
      </Txt>
      {panel.saved === null ? (
        <Txt testID="memory-unset" style={styles.unset}>
          {ui('memory.unset_note')}
        </Txt>
      ) : null}
      <Source draft={draft} change={change} hubUsable={panel.hubGit && !panel.hubRetired} hubRetired={panel.hubRetired} />
      <SwitchRow
        testID="memory-handoff"
        on={draft.on}
        label={ui('memory.handoff')}
        onPress={() => {
          change({ on: !draft.on })
        }}
      />
      <Switches draft={draft} change={change} />
      {draft.on ? <Advanced draft={draft} change={change} /> : null}
      {invalid === undefined ? null : (
        <Txt testID="memory-error" role="alert" style={styles.error}>
          {invalid === 'url' ? ui('memory.invalid_url') : ui('memory.invalid', { field: ui(FIELD_LABELS[invalid]) })}
        </Txt>
      )}
      <View style={styles.foot}>
        <Dbtn small testID="memory-save" label={ui('memory.save')} onPress={save} style={styles.primary} />
      </View>
    </>
  )
}

function HubCopy({ panel }: { panel: Panel }): React.JSX.Element | null {
  const session = useSession()
  const confirm = useConfirm()
  if (!panel.hubRetired) return null
  return (
    <View testID="memory-hub-copy" style={styles.blocker}>
      <Txt style={styles.note}>{ui('memory.hub_retired')}</Txt>
      {panel.hubCopy ? (
        <Dbtn
          small
          danger
          testID="memory-remove-copy"
          label={ui('memory.remove_copy')}
          onPress={async () => {
            if (!(await confirm(ui('memory.remove_confirm'), ui('memory.remove_copy')))) return
            await perform(session, { type: 'memory.removeHubCopy', confirm: true })
          }}
        />
      ) : null}
    </View>
  )
}

export function MemoryScreen({ dashboard }: { dashboard: DashboardState }): React.JSX.Element {
  const session = useSession()
  const panel = dashboard.memory
  const later = useRef(false)
  const prompt = panel?.prompt === true
  useEffect(() => {
    if (!prompt || later.current) return
    later.current = true
    void perform(session, { type: 'memory.later' })
  }, [prompt, session])
  const reports = dashboard.machines.flatMap((machine) => (machine.memory === undefined ? [] : [{ machine, status: machine.memory }]))
  if (panel === undefined) return <></>
  return (
    <Section testID="memory">
      <Form panel={panel} />
      <HubCopy panel={panel} />
      {reports.length === 0 ? null : (
        <>
          <Txt style={styles.heading}>{ui('memory.machines')}</Txt>
          {reports.map(({ machine, status }) => (
            <MachineRow key={machine.id} machine={machine} status={status} />
          ))}
        </>
      )}
    </Section>
  )
}

const styles = StyleSheet.create({
  intro: { color: tokens.color.dim, fontSize: 14, lineHeight: 18.375, marginBottom: 10 },
  unset: { color: tokens.color.warn, fontSize: 14, lineHeight: 18.375, marginBottom: 10 },
  heading: { fontSize: 13, lineHeight: 17.0625, fontWeight: '600', color: tokens.color.accentL, marginTop: 14, marginBottom: 4 },
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, paddingBottom: 6 },
  limit: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  limitName: { flex: 1, minWidth: 0, fontWeight: '500' },
  field: { width: 140, flexShrink: 0 },
  url: { marginBottom: 10 },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375, marginTop: 8 },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10 },
  primary: { backgroundColor: tokens.color.accent },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  blocker: { flexDirection: 'column', alignItems: 'flex-start', gap: 6, marginTop: 4 },
})
