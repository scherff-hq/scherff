import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAcp, type OpenContext, type ProbedAgent } from './open'

export async function probeAcp(ctx: Omit<OpenContext, 'cwd' | 'probe'>): Promise<ProbedAgent> {
  const cwd = mkdtempSync(join(tmpdir(), 'scherff-acp-'))
  let probed: ProbedAgent = { modes: undefined, resume: false }
  try {
    const { conn } = await openAcp({
      ...ctx,
      cwd,
      probe: (result) => {
        probed = result
      },
    })
    await conn.close()
    return probed
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
