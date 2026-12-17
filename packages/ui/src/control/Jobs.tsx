import { StyleSheet, View } from 'react-native'
import { data as shown, jobProgress, jobSections, jobState, jobUpdated, perform, ui } from '@scherff/client'
import type { RunTone } from '@scherff/client'
import type { DashboardState, JobEntry } from '@scherff/client/schemas'
import { useConfirm } from '../list/Ask'
import { useAppState, useSession } from '../session'
import { tokens } from '../theme/tokens'
import { Txt } from '../ui/Txt'
import { data } from '../ui/data'
import { anywhere } from '../chat/text-styles'
import { Dbtn, Foldable, IconBtn, None, Section, listStyles } from './parts'

const TONE_COLOR: Record<RunTone, string | undefined> = {
  ok: tokens.color.live,
  warn: tokens.color.warn,
  error: tokens.color.err,
  neutral: undefined,
}

function currentTime(): number {
  return Date.now()
}

function Detail({ testID, children, wrap }: { testID: string; children: React.ReactNode; wrap?: boolean }): React.JSX.Element {
  return (
    <Txt testID={testID} style={wrap === true ? [styles.detail, anywhere] : styles.detail}>
      {children}
    </Txt>
  )
}

function Buttons({ job }: { job: JobEntry }): React.JSX.Element {
  const session = useSession()
  const confirm = useConfirm()
  const target = { machineId: job.machineId, jobId: job.id }
  const removeJob = async () => {
    if (await confirm(ui('archive.remove_job_confirm', { name: job.name }), ui('archive.remove'))) await perform(session, { type: 'job.remove', ...target })
  }
  return (
    <View style={styles.buttons}>
      {job.archivedAt === undefined ? (
        <IconBtn icon="archive" testID="job-archive" label={ui('archive.archive')} onPress={() => perform(session, { type: 'job.archive', ...target })} />
      ) : (
        <IconBtn icon="restore" testID="job-restore" label={ui('archive.restore')} onPress={() => perform(session, { type: 'job.restore', ...target })} />
      )}
      {job.state === 'running' ? null : <IconBtn danger icon="trash" testID="job-remove" label={ui('archive.remove')} onPress={removeJob} />}
    </View>
  )
}

function Row({ job }: { job: JobEntry }): React.JSX.Element {
  const locale = useAppState((state) => state.locale)
  const now = currentTime()
  const state = jobState(locale, job, now)
  const color = TONE_COLOR[state.tone]
  return (
    <View testID="job" {...data({ id: job.id, state: job.state })} style={listStyles.row}>
      <View style={styles.head}>
        <Txt testID="job-name" style={[listStyles.title, anywhere]}>
          {shown(job.name)}
        </Txt>
        <Buttons job={job} />
      </View>
      <View style={styles.details}>
        <Txt testID="job-state" {...data({ tone: state.tone })} style={[styles.state, color === undefined ? null : { color }]}>
          {state.label}
        </Txt>
        <Detail testID="job-progress">{jobProgress(locale, job)}</Detail>
        {job.fail === 0 ? null : (
          <Txt testID="job-fail" style={[styles.detail, { color: tokens.color.err }]}>
            {ui('jobs.fail', { n: job.fail })}
          </Txt>
        )}
        {job.diff === 0 ? null : (
          <Txt testID="job-diff" style={[styles.detail, { color: tokens.color.warn }]}>
            {ui('jobs.diff', { n: job.diff })}
          </Txt>
        )}
        {job.current === undefined ? null : (
          <Detail testID="job-current" wrap>
            {ui('jobs.current', { item: job.current })}
          </Detail>
        )}
        {job.machineName === undefined ? null : (
          <Detail testID="job-machine">
            {ui('jobs.machine', { name: job.machineName })}
            {job.machineOnline === false ? <Txt style={styles.warn}>{` (${ui('jobs.offline')})`}</Txt> : null}
          </Detail>
        )}
        <Txt testID="job-updated" style={styles.dim}>
          {jobUpdated(locale, job, now)}
        </Txt>
      </View>
    </View>
  )
}

function Group({ name, jobs, scoped }: { name: 'running' | 'ended'; jobs: JobEntry[]; scoped: boolean }): React.JSX.Element | null {
  if (jobs.length === 0) return null
  const title = `${ui(scoped ? `session.jobs_${name}` : `jobs.section_${name}`)} (${String(jobs.length)})`
  const rows = jobs.map((job) => <Row key={`${job.machineId}/${job.id}`} job={job} />)
  return (
    <View testID="job-section" {...data({ section: name })}>
      {scoped ? (
        <Foldable testID="job-fold" kind="section" title={title} defaultOpen={name === 'running'}>
          {rows}
        </Foldable>
      ) : (
        <Section title={title}>{rows}</Section>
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
      {jobs.map((job) => (
        <Row key={`${job.machineId}/${job.id}`} job={job} />
      ))}
    </Foldable>
  )
}

export function Jobs({ dashboard, scoped = false }: { dashboard: DashboardState; scoped?: boolean }): React.JSX.Element {
  const session = useSession()
  const sections = jobSections(dashboard.jobs)
  return (
    <View testID="jobs" style={listStyles.page}>
      {scoped || sections.ended.length === 0 ? null : (
        <View style={styles.bulk}>
          <Dbtn small testID="jobs-archive-finished" label={ui('archive.finished')} onPress={() => perform(session, { type: 'job.archiveFinished' })} />
        </View>
      )}
      {dashboard.jobs.length === 0 ? (
        <Section>
          <None>{ui(scoped ? 'session.empty_jobs' : 'jobs.empty')}</None>
        </Section>
      ) : null}
      <Group name="running" jobs={sections.running} scoped={scoped} />
      <Group name="ended" jobs={sections.ended} scoped={scoped} />
      <ArchivedGroup jobs={sections.archived} scoped={scoped} />
    </View>
  )
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -6 },
  bulk: { flexDirection: 'row', paddingHorizontal: 14 },
  buttons: { flexDirection: 'row', gap: 2, flexShrink: 0 },
  state: { fontSize: 12, lineHeight: 16, flexShrink: 1 },
  details: { flexDirection: 'column', gap: 2 },
  detail: { fontSize: 13, lineHeight: 17.0625 },
  dim: { color: tokens.color.dim, fontSize: 12, lineHeight: 16 },
  warn: { color: tokens.color.warn, fontSize: 13, lineHeight: 17.0625 },
})
