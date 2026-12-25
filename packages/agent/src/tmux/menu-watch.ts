import type { HookEvent, SessionInfo } from '@scherff/protocol'
import type { Exec } from '../util/exec'
import { accountScreenStep } from './account-screen'
import { parseSelectMenu } from './select-menu'
import type { SelectMenu } from './select-menu'

export interface MenuWatchDeps {
  exec: Exec
  sessions: () => SessionInfo[]
  isOurs?: (pane: string) => boolean
  isHosted: (tag: string, pid: number | undefined) => Promise<boolean>
  hook: (event: HookEvent) => Promise<unknown>
  onError: (e: unknown) => void
}

const ASK_TOOL = 'AskUserQuestion'

const keyOf = (menu: SelectMenu): string => JSON.stringify([menu.question, menu.options])

function base(s: SessionInfo, name: string, sessionId: string): HookEvent {
  return {
    tag: s.tag,
    hook_event_name: name,
    session_id: sessionId,
    cwd: s.cwd,
    ...(s.transcriptPath === undefined ? {} : { transcript_path: s.transcriptPath }),
    ...(s.pid === undefined ? {} : { pid: s.pid }),
  }
}

export class MenuWatch {
  private readonly open = new Map<string, string>()
  private readonly confirmed = new Map<string, string>()

  constructor(private readonly deps: MenuWatchDeps) {}

  async tick(): Promise<void> {
    const live = this.deps.sessions().filter((s) => s.connected && s.pane !== undefined && s.sessionId !== undefined)
    for (const tag of [...this.open.keys()]) if (!live.some((s) => s.tag === tag)) this.open.delete(tag)
    for (const tag of [...this.confirmed.keys()]) if (!live.some((s) => s.tag === tag)) this.confirmed.delete(tag)
    for (const s of live) {
      try {
        await this.watch(s)
      } catch (e) {
        this.deps.onError(e)
      }
    }
  }

  private async watch(s: SessionInfo): Promise<void> {
    const { pane, sessionId } = s
    if (pane === undefined || sessionId === undefined || this.deps.isOurs?.(pane) === true) return
    const r = await this.capture(pane)
    const step = r.code === 0 ? accountScreenStep(r.out) : undefined
    if (step !== undefined) return this.leaveAccountScreen(s, pane, step.screen)
    if (r.code === 0) this.confirmed.delete(s.tag)
    this.forward(s, sessionId, r)
  }

  private capture(pane: string) {
    return this.deps.exec(['tmux', 'capture-pane', '-p', '-J', '-t', pane])
  }

  private async leaveAccountScreen(s: SessionInfo, pane: string, screen: string): Promise<void> {
    if (this.confirmed.get(s.tag) === screen || !(await this.deps.isHosted(s.tag, s.pid))) return
    const now = await this.capture(pane)
    const step = now.code === 0 ? accountScreenStep(now.out) : undefined
    if (step?.screen !== screen) return
    if (step.key === 'Enter') this.confirmed.set(s.tag, screen)
    await this.deps.exec(['tmux', 'send-keys', '-t', pane, step.key])
  }

  private forward(s: SessionInfo, sessionId: string, r: { code: number; out: string }): void {
    const menu = r.code === 0 ? parseSelectMenu(r.out) : undefined
    const shown = this.open.get(s.tag)
    const key = menu === undefined ? undefined : keyOf(menu)
    if (shown === key) return
    if (shown !== undefined) {
      this.open.delete(s.tag)
      this.send({ ...base(s, 'PostToolUse', sessionId), tool_name: ASK_TOOL })
    }
    if (menu === undefined || key === undefined) return
    this.open.set(s.tag, key)
    const options = menu.options.map((label) => ({ label, preview: '' }))
    this.send({
      ...base(s, 'PreToolUse', sessionId),
      tool_name: ASK_TOOL,
      tool_input: { questions: [{ question: menu.question, multiSelect: false, options }] },
    })
  }

  private send(event: HookEvent): void {
    this.deps.hook(event).catch(this.deps.onError)
  }
}
