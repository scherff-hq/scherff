import type { HookEvent, MirrorEvent } from '@scherff/protocol'
import { SUBAGENT_TRANSCRIPT, isSubagentEvent } from '../sessions/hook-status'
import { TranscriptTailer } from '../transcript/tailer'

interface MainTail {
  path: string
  tailer: TranscriptTailer
}

export class TranscriptTails {
  private readonly main = new Map<string, MainTail>()
  private readonly subagents = new Map<string, Map<string, TranscriptTailer>>()

  constructor(private readonly onMirror: (tag: string, events: MirrorEvent[]) => void) {}

  follow(ev: HookEvent): void {
    if (isSubagentEvent(ev)) {
      this.followSubagent(ev)
      return
    }
    if (ev.hook_event_name === 'Stop' || ev.hook_event_name === 'StopFailure') this.stopSubagents(ev.tag)
    if (ev.hook_event_name === 'SessionEnd') {
      this.stop(ev.tag)
      return
    }
    const path = ev.transcript_path
    const current = this.main.get(ev.tag)
    if (path === undefined || path === '' || current?.path === path) return
    if (current && ev.hook_event_name !== 'SessionStart') return
    this.stop(ev.tag)
    const tag = ev.tag
    const tailer = new TranscriptTailer(path, (events) => {
      this.onMirror(tag, events)
    })
    tailer.start(true)
    this.main.set(tag, { path, tailer })
  }

  drain(tag: string): MirrorEvent[] {
    return this.main.get(tag)?.tailer.drain() ?? []
  }

  stop(tag: string): void {
    this.main.get(tag)?.tailer.stop()
    this.main.delete(tag)
    this.stopSubagents(tag)
  }

  stopAll(): void {
    for (const tag of [...this.main.keys(), ...this.subagents.keys()]) this.stop(tag)
  }

  private followSubagent(ev: HookEvent): void {
    const path = ev.transcript_path
    if (path === undefined || !SUBAGENT_TRANSCRIPT.test(path)) return
    const tag = ev.tag
    const tails = this.subagents.get(tag) ?? new Map<string, TranscriptTailer>()
    this.subagents.set(tag, tails)
    if (tails.has(path)) return
    const tailer = new TranscriptTailer(path, (events) => {
      const limits = events.filter((e) => e.kind === 'limit')
      if (limits.length > 0) this.onMirror(tag, limits)
    })
    tailer.start(true)
    tails.set(path, tailer)
  }

  private stopSubagents(tag: string): void {
    for (const tailer of this.subagents.get(tag)?.values() ?? []) tailer.stop()
    this.subagents.delete(tag)
  }
}
