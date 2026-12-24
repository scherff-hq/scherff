import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ToolkitCheck } from '@scherff/sdk'

export type ProbeResult = Omit<ToolkitCheck, 'at'>

export interface ProbeOptions {
  fetch?: typeof fetch
  timeoutMs?: number
}

const TIMEOUT_MS = 15_000
const PAGES_MAX = 50
const REFUSED = [401, 403]
const SERVER_ERROR = 500

function lacksScheme(headers: Record<string, string>): boolean {
  const value = Object.entries(headers).find(([name]) => name.toLowerCase() === 'authorization')?.[1]
  return value !== undefined && !value.trim().includes(' ')
}

function failed(error: unknown, status: number | undefined, headers: Record<string, string>): ProbeResult {
  if (status !== undefined && REFUSED.includes(status)) return { state: 'refused', ...(lacksScheme(headers) ? { hint: 'bearer' } : {}) }
  if (status !== undefined && status >= SERVER_ERROR) return { state: 'unreachable', status }
  if (status !== undefined && status >= 300) return { state: 'wrong', status }
  return { state: status === undefined || !(error instanceof Error) || error.name === 'AbortError' ? 'unreachable' : 'wrong' }
}

async function countTools(client: Client, signal: AbortSignal): Promise<number> {
  if (client.getServerCapabilities()?.tools === undefined) return 0
  let count = 0
  let cursor: string | undefined
  for (let page = 0; page < PAGES_MAX; page += 1) {
    const params = cursor === undefined ? {} : { cursor }
    const found = await client.request({ method: 'tools/list', params }, ListToolsResultSchema, { signal })
    count += found.tools.length
    cursor = found.nextCursor
    if (cursor === undefined) break
  }
  return count
}

export async function probeServer(url: string, headers: Record<string, string>, options: ProbeOptions = {}): Promise<ProbeResult> {
  const send = options.fetch ?? fetch
  const signal = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS)
  let status: number | undefined
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers, redirect: 'manual' },
    fetch: async (target, init) => {
      if (init?.method === 'POST') status = undefined
      const response = await send(target, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal })
      if (init?.method === 'POST') ({ status } = response)
      return response
    },
  })
  const client = new Client({ name: 'scherff', version: '1.0.0' })
  try {
    await client.connect(transport, { signal })
    const tools = await countTools(client, signal)
    await transport.terminateSession().catch(() => undefined)
    return { state: 'ok', tools }
  } catch (error) {
    if (signal.aborted) return { state: 'unreachable' }
    return failed(error, status, headers)
  } finally {
    await client.close().catch(() => undefined)
  }
}
