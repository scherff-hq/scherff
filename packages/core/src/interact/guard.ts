import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { PermissionRequest } from '@scherff/protocol'
import type { GuardPanel, IntentResult } from '@scherff/sdk'
import { CONNECTIONS_DIR, KEY_HEADER, NO_CHECKS, loadConnections } from '../connections/connection-store'
import type { StoredConnection } from '../connections/connection-store'
import { checkable } from '../connections/kinds'
import { OK, refuse } from '../input/common'
import type { ActionHandlers } from '../input/common'
import type { HubSession, SessionDirectory } from '../sessions/directory'
import type { SettingsRepo } from '../store/settings'
import { createSecretsFile } from '../toolkit/secrets'
import type { ToolkitSecrets } from '../toolkit/secrets'
import { alwaysAsks, judge, onlyJevMayAllow } from './guard-judge'
import type { Judgement } from './guard-judge'
import { judgeWithModel } from './guard-model'

const GUARD_ID = 'guard'
const GUARD_FILE = 'guard.json'
export const GUARDED_TOOL = 'Bash'
const CHECK_COMMAND = 'ls'
const CHECK_FOLDER = '/project'
const CUT = /(…|\.\.\.)$/

export type Decision = 'allow' | 'deny' | 'ask'

interface Active {
  connection: StoredConnection
  auto: boolean
  jevKey: string | undefined
  ask: boolean
}

export interface GuardOptions {
  settings: SettingsRepo
  secrets: ToolkitSecrets
  connectionSecrets: Pick<ToolkitSecrets, 'get'>
  directory: Pick<SessionDirectory, 'accountOf'>
  log: (e: unknown) => void
  fetch?: typeof fetch
}

export function createGuardSecrets(home: string): ToolkitSecrets {
  return createSecretsFile(join(home, CONNECTIONS_DIR, GUARD_FILE))
}

const squeezed = (text: string): string => text.replace(/\s+/g, '')

export function commandOf(request: PermissionRequest, inputs: readonly unknown[]): string | undefined {
  if (request.tool_name !== GUARDED_TOOL) return undefined
  const preview = squeezed(request.input_preview.replace(CUT, ''))
  if (preview === '') return undefined
  const known = inputs.filter((input) => input !== undefined).map((input) => JSON.stringify(input))
  const matching = new Set(known.filter((text) => squeezed(text).startsWith(preview)))
  const [only] = matching
  if (only === undefined || matching.size !== 1) return undefined
  const { command } = JSON.parse(only) as { command?: unknown }
  return typeof command === 'string' ? command : undefined
}

export class PermissionGuard {
  private readonly send: typeof fetch
  private changed: () => void = () => undefined

  constructor(private readonly options: GuardOptions) {
    this.send = options.fetch ?? fetch
  }

  onChange(listener: () => void): void {
    this.changed = listener
  }

  async panel(): Promise<GuardPanel> {
    return { ready: (await this.key()) !== undefined }
  }

  async decide(s: HubSession, request: PermissionRequest, inputs: readonly unknown[]): Promise<Decision> {
    try {
      const command = commandOf(request, inputs)
      const active = command === undefined ? undefined : await this.activeFor(s)
      if (command === undefined || active === undefined) return 'ask'
      const refused = active.ask ? 'ask' : 'deny'
      if (alwaysAsks(command) || (active.jevKey === undefined && onlyJevMayAllow(command))) return refused
      const judgements = await this.judgements(s, command, active)
      if (judgements.some((judgement) => judgement === 'rejected' || judgement === 'failed')) {
        this.options.log(new Error(`the permission check gave no answer: ${judgements.join(', ')}`))
        return 'ask'
      }
      if (!isDeepStrictEqual(await this.activeFor(s), active)) return 'ask'
      return judgements.every((judgement) => judgement === 'safe') ? 'allow' : refused
    } catch (e) {
      this.options.log(e)
      return 'ask'
    }
  }

  actions(): ActionHandlers {
    return {
      'guard.save': ({ key }) => this.save(key),
      'guard.remove': async () => {
        await this.options.secrets.remove(GUARD_ID)
        this.changed()
        return OK
      },
    }
  }

  private async save(key: string): Promise<IntentResult> {
    const checked = await judge(CHECK_COMMAND, CHECK_FOLDER, key, this.send)
    if (checked === 'rejected') return refuse('connection_key_rejected')
    if (checked === 'failed') return refuse('connection_unreachable')
    await this.options.secrets.replace(GUARD_ID, { headers: { [KEY_HEADER]: key }, env: {} })
    this.changed()
    return OK
  }

  private judgements(s: HubSession, command: string, { connection, auto, jevKey }: Active): Promise<Judgement[]> {
    const checks: Promise<Judgement>[] = []
    if (jevKey !== undefined) checks.push(judge(command, s.cwd, jevKey, this.send))
    if (auto) {
      const { model } = s
      checks.push(
        model === undefined
          ? Promise.resolve('failed')
          : judgeWithModel(command, s.cwd, { connection, model, secrets: this.options.connectionSecrets }, this.send),
      )
    }
    return Promise.all(checks)
  }

  private async key(): Promise<string | undefined> {
    return (await this.options.secrets.get(GUARD_ID)).headers[KEY_HEADER]
  }

  private async activeFor(s: HubSession): Promise<Active | undefined> {
    const account = s.account ?? (s.sessionId === undefined ? undefined : this.options.directory.accountOf(s.sessionId))
    if (account === undefined) return undefined
    const connection = (await loadConnections(this.options.settings))?.find((c) => c.id === account && checkable(c))
    if (connection === undefined) return undefined
    const { auto, jev, ask } = connection.checks ?? NO_CHECKS
    const jevKey = jev ? await this.key() : undefined
    return auto || jevKey !== undefined ? { connection, auto, jevKey, ask } : undefined
  }
}
