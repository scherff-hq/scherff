import { join } from 'node:path'
import type { ToolkitContext } from '../types'
import { JsonMcpWriter } from './json-file'

export function geminiCliWriter(ctx: ToolkitContext, accountId: string, home: string): JsonMcpWriter {
  return new JsonMcpWriter(ctx, {
    provider: 'gemini-cli',
    accountId,
    file: join(home, '.gemini', 'settings.json'),
    marker: join(home, '.gemini'),
    remote: (url, headers) => ({ httpUrl: url, headers }),
  })
}
