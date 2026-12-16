import { JOB_LIST_MAX, sessionLead, type JobOutcome } from '@scherff/protocol'
import type { AgentCore } from '../core/agent-core'
import { hasLiveSession } from '../tmux/keep-awake'
import type { HubState, LocalApiEvents } from '../local/local-api'
import type { AgentParts } from './parts'

export function localEvents(parts: AgentParts, core: () => AgentCore, hubState: () => HubState): LocalApiEvents {
  const { table, tails, launcher, awake } = parts
  const log = (scope: string) => parts.failure(scope)
  return {
    async onHook(ev) {
      try {
        tails.follow(ev)
        return await core().onHook(ev)
      } catch (e) {
        log('hook')(e)
        throw e
      }
    },
    onPermissionRequest(tag, req) {
      core().onPermissionRequest(tag, req)
    },
    async onSync(req) {
      try {
        if (req.cancel === true) {
          await core().cancelTerminalSync(req.cwd)
          return {}
        }
        return await core().terminalSync(req.cwd, req.choice === undefined ? undefined : { choice: req.choice, token: req.token ?? '' })
      } catch (e) {
        log('sync')(e)
        return {}
      }
    },
    onTrust: (cwd, signal) => core().requestTrust(cwd, signal),
    onHandoff: (tag, notePath) => core().onHandoff(tag, notePath),
    onHandoffNote: (tag, note) => core().onHandoffNote(tag, note),
    onAlarm: (tag, op) => core().onAlarm(tag, op),
    onJob: (tag, op) =>
      Promise.resolve().then(async (): Promise<JobOutcome> => {
        if (op.kind === 'watch') return await parts.jobs.watch(tag, op)
        if (op.kind === 'stop') return parts.jobs.stop(op.id)
        return { ok: true, data: { kind: 'list', jobs: parts.jobs.list().slice(-JOB_LIST_MAX) } }
      }),
    onSendFile: (tag, path, caption) => core().offerFile(tag, path, caption),
    hubState,
    listSessions() {
      return table.list().map((s) => ({
        tag: s.tag,
        title: sessionLead(s, parts.favorites).title,
        cwd: s.cwd,
        status: s.status,
        connected: s.connected,
        ...(s.pane === undefined ? {} : { pane: s.pane }),
        ...(s.sessionId === undefined ? {} : { sessionId: s.sessionId }),
      }))
    },
    onBridgeChange(s) {
      if (!s.connected) tails.stop(s.tag)
      awake?.set(hasLiveSession(table.list()))
      core().onBridgeChange(s)
      if (!s.connected) launcher.expected.delete(s.tag)
    },
  }
}
