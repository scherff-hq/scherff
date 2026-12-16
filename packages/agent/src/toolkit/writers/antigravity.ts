import { join } from 'node:path'
import type { ToolkitContext } from '../types'
import { JsonMcpWriter } from './json-file'

export function antigravityWriter(ctx: ToolkitContext, accountId: string, home: string): JsonMcpWriter {
  return new JsonMcpWriter(ctx, {
    provider: 'antigravity',
    accountId,
    file: join(home, '.gemini', 'config', 'mcp_config.json'),
    marker: join(home, '.gemini'),
    remote: (url, headers) => ({ serverUrl: url, headers }),
  })
}
