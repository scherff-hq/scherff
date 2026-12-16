import {
  ApiFailure,
  canRunInTerminal,
  commandAction,
  commandInsert,
  commandsFor,
  draftOf,
  editableText,
  notice,
  perform,
  runLineOf,
  saveDraft,
  ui,
} from '@scherff/client'
import type { Command } from '@scherff/client'
import type { Message } from '@scherff/sdk/browser'
import type { Session } from '../session'

type ComposerKind = 'plain' | 'reply' | 'edit'

export interface ComposerSnapshot {
  text: string
  kind: ComposerKind
  target: Message | undefined
  busy: boolean
  menuOpen: boolean
  picked: number
  commands: Command[]
  version: number
}

export interface ComposerControl {
  snapshot: () => ComposerSnapshot
  subscribe: (listener: () => void) => () => void
  change: (text: string) => void
  submit: () => void
  cancel: () => void
  reply: (message: Message) => void
  edit: (message: Message) => void
  take: () => string
  give: (text: string) => void
  focus: () => void
  attach: (focus: (() => void) | undefined) => void
  dispose: () => void
  closeMenu: () => void
  pick: (index: number) => void
  hover: (index: number) => void
  key: (event: { key: string; shiftKey: boolean }) => boolean
}

const SLASH_WORD = /^\/\S*$/

type Deps = Pick<Session, 'state' | 'api' | 'toast' | 'storage' | 'outbox'> & { tag: string; run: (line: string) => Promise<boolean> }

interface Box {
  text: string
  kind: ComposerKind
  target: Message | undefined
  busy: boolean
  menuOpen: boolean
  picked: number
  version: number
}

interface Core {
  deps: Deps
  box: Box
  listeners: Set<() => void>
  cached: ComposerSnapshot | undefined
  focuser: (() => void) | undefined
  alive: boolean
}

function commandsOf(core: Core): Command[] {
  const { box, deps } = core
  if (box.kind === 'edit' || !SLASH_WORD.test(box.text)) return []
  return commandsFor(deps.state, deps.tag, box.text)
}

function emit(core: Core): void {
  core.box.version += 1
  core.cached = undefined
  for (const listener of [...core.listeners]) listener()
}

function save(core: Core, text: string): void {
  saveDraft(core.deps.state, core.deps.storage, core.deps.tag, text)
}

function restoreDraft(core: Core): void {
  core.box.text = draftOf(core.deps.state, core.deps.tag)
}

function reset(core: Core): void {
  core.box.kind = 'plain'
  core.box.target = undefined
}

function updateMenu(core: Core): void {
  const { box } = core
  const next = commandsOf(core)
  if (next.length === 0) {
    box.menuOpen = false
    return
  }
  box.picked = box.menuOpen ? Math.min(box.picked, next.length - 1) : 0
  box.menuOpen = true
}

function choose(core: Core, index: number): void {
  const { state, api, toast, tag } = core.deps
  const command = commandsOf(core)[index]
  const insert = command === undefined ? undefined : commandInsert(command.name)
  const text = insert ?? ''
  core.box.menuOpen = false
  save(core, text)
  core.box.text = text
  emit(core)
  const action = command === undefined ? undefined : commandAction(command.name, tag)
  if (action !== undefined) void perform({ api, state, toast }, action)
}

async function deliverEdit(core: Core, text: string): Promise<void> {
  const { state, api, toast } = core.deps
  const { box } = core
  const target = box.target
  if (target === undefined) return
  box.busy = true
  emit(core)
  try {
    const result = await api.intent({ type: 'userEdit', messageId: target.id, text })
    if (!result.ok) toast(notice(state.locale, result.code, result.params))
    else if (core.alive) {
      reset(core)
      restoreDraft(core)
    }
  } catch (error) {
    if (!(error instanceof ApiFailure)) throw error
    toast(ui('chat.send_failed'))
  } finally {
    box.busy = false
    emit(core)
  }
}

function begin(core: Core, kind: 'reply' | 'edit', message: Message): void {
  const { box } = core
  if (box.kind === 'edit') restoreDraft(core)
  box.kind = kind
  box.target = message
  if (kind === 'edit') box.text = editableText(message)
  box.menuOpen = false
  emit(core)
  core.focuser?.()
}

async function runLine(core: Core, text: string, line: string): Promise<void> {
  const { box } = core
  const { kind, target } = box
  save(core, '')
  reset(core)
  box.text = ''
  box.menuOpen = false
  emit(core)
  if (await core.deps.run(line)) return
  if (!core.alive || box.text !== '' || box.kind !== 'plain') return
  box.text = text
  box.kind = kind
  box.target = target
  save(core, text)
  emit(core)
}

function submit(core: Core): void {
  const { box } = core
  const text = box.text.trim()
  if (text === '' || box.busy) return
  if (box.kind === 'edit') {
    void deliverEdit(core, text)
    return
  }
  const line = runLineOf(text)
  if (text.startsWith('!') && canRunInTerminal(core.deps.state, core.deps.tag)) {
    if (line === undefined) core.deps.toast(notice(core.deps.state.locale, 'terminal_one_line'))
    else void runLine(core, text, line)
    return
  }
  const replyTo = box.kind === 'reply' ? box.target?.id : undefined
  save(core, '')
  reset(core)
  box.text = ''
  box.menuOpen = false
  emit(core)
  core.deps.outbox.send(core.deps.tag, text, replyTo)
}

function handleKey(core: Core, event: { key: string; shiftKey: boolean }): boolean {
  const { box } = core
  const shown = commandsOf(core)
  if (!box.menuOpen || shown.length === 0) return false
  const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (move !== 0) {
    box.picked = (box.picked + move + shown.length) % shown.length
    emit(core)
  } else if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') choose(core, box.picked)
  else if (event.key === 'Escape') {
    box.menuOpen = false
    emit(core)
  } else return false
  return true
}

function textActions(core: Core): Pick<ComposerControl, 'change' | 'submit' | 'cancel' | 'reply' | 'edit' | 'take' | 'give'> {
  const { box } = core
  return {
    change(text) {
      box.text = text
      if (box.kind !== 'edit') save(core, text)
      updateMenu(core)
      emit(core)
    },
    submit: () => {
      submit(core)
    },
    cancel() {
      const editing = box.kind === 'edit'
      reset(core)
      if (editing) restoreDraft(core)
      emit(core)
    },
    reply: (message) => {
      begin(core, 'reply', message)
    },
    edit: (message) => {
      begin(core, 'edit', message)
    },
    take() {
      const text = box.text
      if (box.kind === 'edit') return ''
      save(core, '')
      box.text = ''
      emit(core)
      return text
    },
    give(text) {
      if (!core.alive || box.text !== '' || box.kind === 'edit') return
      box.text = text
      save(core, text)
      emit(core)
    },
  }
}

function menuActions(core: Core): Pick<ComposerControl, 'closeMenu' | 'pick' | 'hover' | 'key'> {
  const { box } = core
  return {
    closeMenu() {
      if (!box.menuOpen) return
      box.menuOpen = false
      emit(core)
    },
    pick: (index) => {
      choose(core, index)
    },
    hover(index) {
      if (box.picked === index) return
      box.picked = index
      emit(core)
    },
    key: (event) => handleKey(core, event),
  }
}

export function createComposerControl(deps: Deps): ComposerControl {
  const core: Core = {
    deps,
    box: { text: draftOf(deps.state, deps.tag), kind: 'plain', target: undefined, busy: false, menuOpen: false, picked: 0, version: 0 },
    listeners: new Set(),
    cached: undefined,
    focuser: undefined,
    alive: true,
  }
  return {
    snapshot() {
      core.cached ??= { ...core.box, commands: commandsOf(core) }
      return core.cached
    },
    subscribe(listener) {
      core.listeners.add(listener)
      return () => {
        core.listeners.delete(listener)
      }
    },
    focus: () => {
      core.focuser?.()
    },
    attach(focus) {
      core.focuser = focus
    },
    dispose() {
      core.alive = false
    },
    ...textActions(core),
    ...menuActions(core),
  }
}
