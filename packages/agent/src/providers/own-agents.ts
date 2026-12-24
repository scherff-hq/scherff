import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { OWN_AGENT_MODES_MAX, OWN_AGENT_MODE_TEXT_MAX, OWN_AGENTS_MAX, ownAgentModeSchema, ownAgentSchema } from '@scherff/protocol'
import type { OwnAgent, OwnAgentInput, OwnAgentMode } from '@scherff/protocol'
import { parse } from 'shell-quote'
import { z } from 'zod'
import type { OpenContext, SessionModes } from '../acp/open'
import { probeAcp } from '../acp/probe'
import { providerConfigSchema, type ProviderConfig } from '../config/agent-config'
import { errorText } from '../util/exec'
import { AgentFailure } from '../util/failure'
import { writeFileAtomic } from '../util/fs'
import { maskSecrets } from '../util/text'
import { findBinary, type BinaryLookup } from './find-binary'
import type { ProviderRegistry } from './registry'

const DEFAULT_MODE = 'default'
const REFUSED_MODE = 'yolo'
const ID_CHARS = 8
const MIN_MASKED = 4
const MAX_REASON = 300

const storedSchema = z.array(ownAgentSchema.extend({ cmd: z.array(z.string().min(1)).min(1), env: z.record(z.string(), z.string()), resume: z.boolean() }))

type Stored = z.infer<typeof storedSchema>[number]

export interface OwnAgentsOptions {
  registry: ProviderRegistry
  home: string
  lookup: BinaryLookup
  open: Omit<OpenContext, 'provider' | 'cwd' | 'signal' | 'log' | 'probe' | 'env' | 'resume' | 'mcp'>
  inUse(id: string): boolean
  newId(): string
  announce(): void
  onError(e: unknown): void
}

function modesOf(modes: SessionModes | undefined): OwnAgentMode[] {
  return (modes?.availableModes ?? [])
    .filter((mode) => mode.id !== REFUSED_MODE)
    .flatMap(({ id, name, description }) => {
      const parsed = ownAgentModeSchema.safeParse({
        id,
        name: (name ?? id).slice(0, OWN_AGENT_MODE_TEXT_MAX),
        ...(description == null ? {} : { description: description.slice(0, OWN_AGENT_MODE_TEXT_MAX) }),
      })
      return parsed.success ? [parsed.data] : []
    })
    .slice(0, OWN_AGENT_MODES_MAX)
}

function wordsOf(command: string): string[] {
  const quotes = command.replace(/\\./g, '').replace(/"[^"]*"|'[^']*'/g, '')
  const words = /["']/.test(quotes) ? [] : parse(command, (name) => `$${name}`)
  if (words.length === 0 || !words.every((word) => typeof word === 'string' && word !== '')) throw new AgentFailure('acp_command_invalid')
  return words as string[]
}

export class OwnAgents {
  private stored: Stored[]
  private readonly file: string
  private broken = false

  constructor(private readonly options: OwnAgentsOptions) {
    this.file = join(options.home, 'own-agents.json')
    this.stored = this.load()
    for (const entry of this.stored) this.activate(entry)
  }

  list(): OwnAgent[] {
    return this.stored.map(({ id, label, modes, mode }) => ({ id, label, modes, ...(mode === undefined ? {} : { mode }) }))
  }

  async add({ label, command, env }: OwnAgentInput): Promise<string> {
    this.requireRoom(label)
    const [program = '', ...args] = wordsOf(command)
    const binary = isAbsolute(program) ? program : findBinary(program, this.options.lookup)
    if (binary === undefined || !existsSync(binary)) throw new AgentFailure('acp_command_missing', { command: program, machine: this.options.open.machine })
    const draft = { id: this.freshId(), label, cmd: [binary, ...args], env }
    const probed = await this.probe(draft)
    const modes = modesOf(probed.modes)
    if (modes.length === 0) throw new AgentFailure('acp_no_modes', { provider: label })
    this.requireRoom(label)
    const mode = modes.some((m) => m.id === DEFAULT_MODE) ? { mode: DEFAULT_MODE } : {}
    this.commit([...this.stored, { ...draft, modes, ...mode, resume: probed.resume }])
    return draft.id
  }

  setMode(id: string, mode: string): void {
    const entry = this.require(id)
    if (!entry.modes.some((m) => m.id === mode)) throw new AgentFailure('acp_mode_unknown', { provider: entry.label })
    this.commit(this.stored.map((e) => (e.id === id ? { ...e, mode } : e)))
  }

  remove(id: string): void {
    const entry = this.require(id)
    if (this.options.inUse(id)) throw new AgentFailure('acp_in_use', { provider: entry.label })
    this.commit(this.stored.filter((e) => e.id !== id))
    this.options.registry.drop(id)
    this.options.announce()
  }

  private commit(next: Stored[]): void {
    if (this.broken) throw new AgentFailure('internal', undefined, `${this.file} cannot be read`)
    writeFileAtomic(this.file, JSON.stringify(next, null, 2) + '\n', 0o600)
    this.stored = next
    for (const entry of next) this.activate(entry)
    this.options.announce()
  }

  private async probe(draft: Pick<Stored, 'id' | 'label' | 'cmd' | 'env'>): ReturnType<typeof probeAcp> {
    const hide = (text: string): string => {
      const values = Object.values(draft.env).filter((value) => value.length >= MIN_MASKED)
      return maskSecrets(values.reduce((shown, value) => shown.replaceAll(value, '***'), text)).slice(0, MAX_REASON)
    }
    try {
      return await probeAcp({
        ...this.options.open,
        provider: this.configOf(draft, DEFAULT_MODE, false),
        signal: new AbortController().signal,
        log: (line) => {
          this.options.onError(new Error(hide(line)))
        },
      })
    } catch (e) {
      if (!(e instanceof AgentFailure))
        throw new AgentFailure('provider_failed', { provider: draft.label, machine: this.options.open.machine }, hide(errorText(e)))
      throw new AgentFailure(e.code, e.params, e.detail === undefined ? undefined : hide(e.detail))
    }
  }

  private configOf({ id, label, cmd, env }: Pick<Stored, 'id' | 'label' | 'cmd' | 'env'>, approvalMode: string, resume: boolean): ProviderConfig {
    const { sessionPath, envPath } = this.options.lookup
    const path = [dirname(cmd[0] ?? ''), sessionPath, envPath ?? process.env.PATH].filter((part) => part !== undefined && part !== '').join(delimiter)
    return providerConfigSchema.parse({ id, label, cmd, env: { PATH: path, ...env }, approvalMode, resume })
  }

  private activate(entry: Stored): void {
    if (entry.mode !== undefined) this.options.registry.put(this.configOf(entry, entry.mode, entry.resume))
  }

  private require(id: string): Stored {
    const entry = this.stored.find((e) => e.id === id)
    if (entry === undefined) throw new AgentFailure('provider_unknown', { provider: id })
    return entry
  }

  private requireRoom(label: string): void {
    if (this.stored.length >= OWN_AGENTS_MAX) throw new AgentFailure('acp_limit', { count: OWN_AGENTS_MAX })
    const taken = [{ id: 'claude', label: 'Claude' }, ...this.options.registry.active, ...this.stored]
    if (taken.some((p) => p.label.toLowerCase() === label.toLowerCase())) throw new AgentFailure('acp_name_taken', { provider: label })
  }

  private freshId(): string {
    return `own-${this.options.newId().replaceAll('-', '').slice(0, ID_CHARS)}`
  }

  private load(): Stored[] {
    if (!existsSync(this.file)) return []
    try {
      return storedSchema.parse(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch (e) {
      this.broken = true
      this.options.onError(new Error(`${this.file} cannot be read: ${e instanceof Error ? e.name : 'error'}`))
      return []
    }
  }
}
