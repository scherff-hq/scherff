import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { data as shown, jobPercent, jobProgress, jobSections, jobState, jobTransferLine, jobUpdated, perform, ui } from '@scherff/client'
import type { DashboardState, JobEntry } from '@scherff/client/schemas'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { anywhere } from '../chat/text-styles'
import { ItemRow, TONE_COLOR, itemText } from './ItemRow'
import { Dbtn, Foldable, None, Section, listStyles } from './parts'

function currentTime(): number {
  return Date.now()
}

function Buttons({ job }: { job: JobEntry }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const target = { machineId: job.machineId, jobId: job.id }
  const removeJob = async () => {
    if (await confirm(ui('archive.remove_job_confirm', { name: job.name }), ui('archive.remove'))) await perform(session, { type: 'job.remove', ...target })
  }
  return (
    <>
      {job.archivedAt === undefined ? (
        <Dbtn small testID="job-archive" label={ui('archive.archive')} onPress={() => perform(session, { type: 'job.archive', ...target })} />
      ) : (
        <Dbtn small testID="job-restore" label={ui('archive.restore')} onPress={() => perform(session, { type: 'job.restore', ...target })} />
      )}
      {job.state === 'running' ? null : <Dbtn small danger testID="job-remove" label={ui('archive.remove')} onPress={removeJob} />}
    </>
  )
}

function Bar({ job }: { job: JobEntry }): React.JSX.Element | null {
  const n = jobPercent(job)
  if (n === undefined || job.state === 'finished') return null
  const stalled = job.silent || job.unreachable === true
  const color = job.state === 'running' ? (stalled ? tokens.color.warn : tokens.color.accent) : tokens.color.dim
  return (
    <View testID="job-bar" {...data({ percent: String(n) })} style={styles.track}>
      <View style={[styles.fill, { width: `${String(n)}%`, backgroundColor: color }]} />
    </View>
  )
}

function Speed({ job }: { job: JobEntry }): React.JSX.Element | null {
  const locale = useAppState((state) => state.locale)
  const line = jobTransferLine(locale, job)
  if (line === undefined) return null
  return (
    <Txt testID="job-transfer" style={itemText.sub}>
      {line}
    </Txt>
  )
}

function State({ job }: { job: JobEntry }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const state = jobState(locale, job, currentTime())
  const color = TONE_COLOR[state.tone]
  return (
    <View style={styles.states}>
      <Txt testID="job-state" {...data({ tone: state.tone })} style={[itemText.sub, color === undefined ? null : { color }]}>
        {state.label}
      </Txt>
      {job.fail === 0 ? null : (
        <Txt testID="job-fail" style={[itemText.sub, { color: tokens.color.err }]}>
          {ui('jobs.fail', { n: job.fail })}
        </Txt>
      )}
      {job.diff === 0 ? null : (
        <Txt testID="job-diff" style={itemText.warn}>
          {ui('jobs.diff', { n: job.diff })}
        </Txt>
      )}
      {job.machineOnline === false ? <Txt style={itemText.warn}>{`${job.machineName ?? ''} ${ui('jobs.offline')}`.trim()}</Txt> : null}
    </View>
  )
}

function Facts({ job }: { job: JobEntry }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  return (
    <>
      {job.machineName === undefined ? null : (
        <Txt testID="job-machine" style={itemText.sub}>
          {ui('jobs.machine', { name: job.machineName })}
          {job.machineOnline === false ? <Txt style={itemText.warn}>{` (${ui('jobs.offline')})`}</Txt> : null}
        </Txt>
      )}
      {job.host === undefined ? null : (
        <Txt testID="job-host" style={[itemText.sub, anywhere]}>
          {ui('jobs.host', { host: job.host })}
        </Txt>
      )}
      <Txt testID="job-updated" style={itemText.sub}>
        {jobUpdated(locale, job, currentTime())}
      </Txt>
    </>
  )
}

function Row({ job, first }: { job: JobEntry; first: boolean }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  return (
    <ItemRow
      testID="job"
      extra={{ id: job.id, state: job.state }}
      first={first}
      titleID="job-name"
      title={job.name}
      value={
        <Txt testID="job-progress" style={itemText.value}>
          {jobProgress(locale, job)}
        </Txt>
      }
      facts={<Facts job={job} />}
      actions={<Buttons job={job} />}
    >
      <Bar job={job} />
      <Speed job={job} />
      {job.current === undefined || job.state === 'finished' ? null : (
        <Txt testID="job-current" style={[styles.current, anywhere]}>
          {job.state === 'running' ? shown(job.current) : ui('jobs.last_seen', { item: job.current })}
        </Txt>
      )}
      <State job={job} />
    </ItemRow>
  )
}

interface GroupProps {
  name: 'running' | 'ended'
  jobs: JobEntry[]
  scoped: boolean
  action?: ReactNode
}

function Group({ name, jobs, scoped, action }: GroupProps): React.JSX.Element | null {
  if (jobs.length === 0) return null
  const title = `${ui(scoped ? `session.jobs_${name}` : `jobs.section_${name}`)} (${String(jobs.length)})`
  const rows = jobs.map((job, at) => <Row key={`${job.machineId}/${job.id}`} job={job} first={at === 0} />)
  return (
    <View testID="job-section" {...data({ section: name })}>
      {scoped ? (
        <Foldable testID="job-fold" kind="section" title={title} defaultOpen={name === 'running'}>
          {rows}
        </Foldable>
      ) : (
        <Section title={title} action={action}>
          {rows}
        </Section>
      )}
    </View>
  )
}

function ArchivedGroup({ jobs, scoped }: { jobs: JobEntry[]; scoped: boolean }): React.JSX.Element | null {
  if (jobs.length === 0) return null
  return (
    <Foldable
      testID="job-archive-section"
      kind="archive"
      title={`${ui(scoped ? 'session.jobs_archive' : 'archive.section')} (${String(jobs.length)})`}
      defaultOpen={false}
    >
      {jobs.map((job, at) => (
        <Row key={`${job.machineId}/${job.id}`} job={job} first={at === 0} />
      ))}
    </Foldable>
  )
}

export function Jobs({ dashboard, scoped = false }: { dashboard: DashboardState; scoped?: boolean }): React.JSX.Element {
  const session = useSession()
  const sections = jobSections(dashboard.jobs)
  const archive = scoped ? undefined : (
    <Dbtn small testID="jobs-archive-finished" label={ui('archive.finished')} onPress={() => perform(session, { type: 'job.archiveFinished' })} />
  )
  return (
    <View testID="jobs" style={listStyles.page}>
      {dashboard.jobs.length === 0 ? (
        <Section>
          <None>{ui(scoped ? 'session.empty_jobs' : 'jobs.empty')}</None>
        </Section>
      ) : null}
      <Group name="running" jobs={sections.running} scoped={scoped} />
      <Group name="ended" jobs={sections.ended} scoped={scoped} action={archive} />
      <ArchivedGroup jobs={sections.archived} scoped={scoped} />
    </View>
  )
}

const styles = StyleSheet.create({
  track: { height: 4, borderRadius: 2, backgroundColor: tokens.color.field, overflow: 'hidden', marginVertical: 3 },
  fill: { height: '100%', borderRadius: 2 },
  current: { fontSize: 13, lineHeight: 17.0625 },
  states: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
})
