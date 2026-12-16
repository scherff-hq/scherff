import { useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { data as shown, memoryDraftOf, memorySettingsOf, perform, ui } from '@scherff/client'
import type { MemoryDraft, MemoryField } from '@scherff/client'
import type { DashboardState } from '@scherff/client/schemas'
import { Field } from '../flows/Dialog'
import { Dot, RowButton } from '../flows/Choice'
import { useConfirm } from '../list/Ask'
import { useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { MachineRow } from './MemoryMachines'
import { Setting } from './Settings'
import { Dbtn, Section } from './parts'

type Panel = NonNullable<DashboardState['memory']>

const FIELD_LABELS = {
  thresholdTokens: 'memory.threshold',
  subagentThresholdTokens: 'memory.subagent_threshold',
  helloTimeoutMs: 'memory.hello_timeout',
} as const

type NumberField = keyof typeof FIELD_LABELS

const NUMBER_FIELDS: NumberField[] = ['thresholdTokens', 'subagentThresholdTokens', 'helloTimeoutMs']

const FIELD_IDS: Record<NumberField, string> = {
  thresholdTokens: 'memory-threshold',
  subagentThresholdTokens: 'memory-subagent-threshold',
  helloTimeoutMs: 'memory-hello-timeout',
}

function SourceOption({ id, on, label, hint, onPress }: { id: string; on: boolean; label: string; hint?: string; onPress: () => void }): React.JSX.Element {
  return (
    <View style={styles.option}>
      <RowButton testID={id} extra={{}} on={on} onPress={onPress}>
        <Dot on={on} />
        <Txt style={styles.optionText}>{shown(label)}</Txt>
      </RowButton>
      {hint === undefined ? null : <Txt style={styles.hint}>{hint}</Txt>}
    </View>
  )
}

function Switch({
  id,
  kind,
  on,
  name,
  hint,
  disabled = false,
  onPress,
}: {
  id: string
  kind: string
  on: boolean
  name: 'handoff' | 'rules' | 'jobs' | 'skills'
  hint?: string
  disabled?: boolean
  onPress: () => void
}): React.JSX.Element {
  return (
    <View style={styles.switch}>
      <Setting
        kind={kind}
        testID={id}
        label={ui(on ? `memory.${name}_on` : `memory.${name}_off`)}
        action={ui(on ? 'memory.turn_off' : 'memory.turn_on')}
        disabled={disabled}
        run={() => {
          onPress()
          return Promise.resolve()
        }}
      />
      {hint === undefined ? null : <Txt style={styles.switchHint}>{hint}</Txt>}
    </View>
  )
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

function Handoff({ draft, change }: DraftProps): React.JSX.Element {
  return (
    <>
      <Switch
        id="memory-handoff"
        kind="memory-handoff"
        on={draft.on}
        name="handoff"
        onPress={() => {
          change({ on: !draft.on })
        }}
      />
      {draft.on ? (
        <View style={styles.list}>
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
        </View>
      ) : null}
    </>
  )
}

function Sources({ draft, change, hubUsable, hubRetired }: DraftProps & { hubUsable: boolean; hubRetired: boolean }): React.JSX.Element {
  return (
    <>
      <Txt style={styles.heading}>{ui('memory.source')}</Txt>
      <SourceOption
        id="memory-source-hub"
        on={draft.source === 'hub'}
        label={ui('memory.source_hub')}
        hint={ui(hubRetired ? 'memory.hub_retired' : hubUsable ? 'memory.source_hub_hint' : 'memory.source_hub_disabled')}
        onPress={() => {
          if (hubUsable) change({ source: 'hub' })
        }}
      />
      <SourceOption
        id="memory-source-git"
        on={draft.source === 'git'}
        label={ui('memory.source_git')}
        hint={ui('memory.source_git_hint')}
        onPress={() => {
          change({ source: 'git' })
        }}
      />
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
      <SourceOption
        id="memory-source-off"
        on={draft.source === 'off'}
        label={ui('memory.source_off')}
        onPress={() => {
          change({ source: 'off' })
        }}
      />
    </>
  )
}

function Rules({ draft, change }: DraftProps): React.JSX.Element {
  return (
    <View style={styles.rules}>
      <Switch
        id="memory-rules"
        kind="memory-rules"
        on={draft.rules}
        name="rules"
        hint={ui('memory.rules_hint')}
        onPress={() => {
          change({ rules: !draft.rules })
        }}
      />
      <Switch
        id="memory-jobs"
        kind="memory-jobs"
        on={draft.jobs}
        name="jobs"
        hint={ui('memory.jobs_hint')}
        disabled={!draft.rules}
        onPress={() => {
          change({ jobs: !draft.jobs })
        }}
      />
      <Switch
        id="memory-skills"
        kind="memory-skills"
        on={draft.skills}
        name="skills"
        hint={ui('memory.skills_hint')}
        disabled={draft.source === 'off'}
        onPress={() => {
          change({ skills: !draft.skills })
        }}
      />
    </View>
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
      <Handoff draft={draft} change={change} />
      <Sources draft={draft} change={change} hubUsable={panel.hubGit && !panel.hubRetired} hubRetired={panel.hubRetired} />
      <Rules draft={draft} change={change} />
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
  intro: { color: tokens.color.dim, fontSize: 14, lineHeight: 18.375, marginBottom: 10, maxWidth: 600 },
  unset: { color: tokens.color.warn, fontSize: 14, lineHeight: 18.375, marginBottom: 10, maxWidth: 600 },
  heading: { fontSize: 13, lineHeight: 17.0625, fontWeight: '600', color: tokens.color.accentL, marginTop: 14, marginBottom: 4 },
  option: { maxWidth: 600 },
  optionText: { flexShrink: 1, minWidth: 0 },
  hint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, paddingLeft: 36, marginBottom: 4 },
  switch: { alignItems: 'flex-start', gap: 6, maxWidth: 600 },
  switchHint: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625 },
  rules: { marginTop: 18 },
  list: { flexDirection: 'column', gap: 8, maxWidth: 600, marginTop: 10 },
  limit: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  limitName: { flex: 1, minWidth: 0, fontWeight: '500' },
  field: { width: 140, flexShrink: 0 },
  url: { maxWidth: 600, marginLeft: 36, width: 'auto' },
  error: { color: tokens.color.err, fontSize: 14, lineHeight: 18.375, marginTop: 8, maxWidth: 600 },
  foot: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 10, maxWidth: 600 },
  primary: { backgroundColor: tokens.color.accent },
  note: { color: tokens.color.dim, fontSize: 13, lineHeight: 17.0625, flexShrink: 1, minWidth: 0 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
  blocker: { flexDirection: 'column', alignItems: 'flex-start', gap: 6, marginTop: 4 },
})
