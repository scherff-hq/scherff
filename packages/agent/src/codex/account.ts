import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderModel } from '@scherff/protocol'
import { z } from 'zod'
import { readModels } from '../acp/models'
import { AcpConnection, AcpError } from '../acp/rpc'
import type { SpawnChild } from '../acp/types'
import type { Clock } from '../util/clock'

const AUTH_REQUIRED_CODE = -32000
const REQUEST_MS = 15_000
const LIMITS = { killMs: 3_000, drainMs: 250, maxLineLength: 1_048_576 }
const AUTH_TRIES = 20
const AUTH_WAIT_MS = 250

const authSchema = z.looseObject({
  state: z.string(),
  accounts: z.array(z.looseObject({ email: z.string().optional(), active: z.boolean().optional() })).optional(),
})
const modelsSchema = z.looseObject({
  models: z.looseObject({ availableModels: z.array(z.looseObject({ modelId: z.string(), name: z.string().nullish() })) }),
})
const quotaSchema = z.looseObject({ pools: z.array(z.unknown()) })

export interface CodexAccountOptions {
  cmd: string[]
  version: string
  spawn: SpawnChild
  clock: Clock
}

export type CodexUsage = { loggedIn: false } | { loggedIn: true; pools: unknown[] }

async function connected<T>(options: CodexAccountOptions, work: (conn: AcpConnection) => Promise<T>): Promise<T> {
  const conn = new AcpConnection(options.spawn(options.cmd, { env: { NO_BROWSER: '1' } }), { ...LIMITS, clock: options.clock })
  try {
    const clientInfo = { name: 'scherff', title: 'Scherff', version: options.version }
    await conn.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo }, REQUEST_MS)
    return await work(conn)
  } finally {
    await conn.close()
  }
}

export function codexEmail(options: CodexAccountOptions): Promise<string | undefined> {
  return connected(options, async (conn) => {
    for (let attempt = 0; attempt < AUTH_TRIES; attempt++) {
      const { state, accounts = [] } = authSchema.parse(await conn.request('auth/status', {}, REQUEST_MS))
      if (state !== 'unknown') return (accounts.find((account) => account.active === true) ?? accounts[0])?.email
      await new Promise<void>((resolve) => options.clock.setTimeout(resolve, AUTH_WAIT_MS))
    }
    return undefined
  })
}

export function codexUsage(options: CodexAccountOptions): Promise<CodexUsage> {
  return connected(options, async (conn) => {
    try {
      return { loggedIn: true, pools: quotaSchema.parse(await conn.request('quota/status', {}, REQUEST_MS)).pools }
    } catch (e) {
      if (e instanceof AcpError && e.rpcCode === AUTH_REQUIRED_CODE) return { loggedIn: false }
      throw e
    }
  })
}

export function codexModels(options: CodexAccountOptions): Promise<ProviderModel[]> {
  return connected(options, async (conn) => {
    const cwd = mkdtempSync(join(tmpdir(), 'scherff-codex-'))
    try {
      const { models } = modelsSchema.parse(await conn.request('session/new', { cwd, mcpServers: [] }, REQUEST_MS))
      return readModels(models.availableModels.map((m) => ({ id: m.modelId, label: m.name ?? '' })))
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
}
