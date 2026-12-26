export interface ScriptRun {
  code: number
  out: string
  err: string
  timedOut: boolean
}

const DRAIN_MS = 500

function collect(stream: ReadableStream<Uint8Array>): { done: Promise<void>; text(): string; cancel(): void } {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const read = async (): Promise<void> => {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return
      text += decoder.decode(chunk.value, { stream: true })
    }
  }
  return {
    done: read(),
    text: () => text,
    cancel: () => {
      reader.cancel().catch(() => undefined)
    },
  }
}

export async function runScript(cmd: string[], script: string, env: Record<string, string | undefined>, timeoutMs: number): Promise<ScriptRun> {
  const proc = Bun.spawn(cmd, { stdin: Buffer.from(script), stdout: 'pipe', stderr: 'pipe', env })
  const state = { timedOut: false }
  const timer = setTimeout(() => {
    state.timedOut = true
    proc.kill('SIGKILL')
  }, timeoutMs)
  const out = collect(proc.stdout)
  const err = collect(proc.stderr)
  try {
    const code = await proc.exited
    await Promise.race([Promise.all([out.done, err.done]), Bun.sleep(DRAIN_MS)])
    return { code, out: out.text(), err: err.text(), timedOut: state.timedOut }
  } finally {
    clearTimeout(timer)
    out.cancel()
    err.cancel()
  }
}
