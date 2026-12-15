export const CHUNK_CHARS = 1000

const HIGH_SURROGATE = /[\ud800-\udbff]/

export interface BatchDeps {
  send: (chunk: string) => Promise<void>
  fail: () => void
}

export interface Batcher {
  push(text: string): void
  stop(): void
}

export function splitChunks(text: string, size: number): string[] {
  const chunks: string[] = []
  let from = 0
  while (from < text.length) {
    let end = Math.min(text.length, from + size)
    if (end < text.length && HIGH_SURROGATE.test(text.charAt(end - 1))) end -= 1
    chunks.push(text.slice(from, end))
    from = end
  }
  return chunks
}

export function createBatcher(deps: BatchDeps): Batcher {
  let typed = ''
  let sending = false
  let queued = false
  let stopped = false
  const halted = (): boolean => stopped

  async function drain(): Promise<void> {
    sending = true
    try {
      while (typed !== '' && !halted()) {
        const text = typed
        typed = ''
        for (const chunk of splitChunks(text, CHUNK_CHARS)) {
          if (halted()) return
          await deps.send(chunk)
        }
      }
    } catch {
      if (!halted()) {
        stopped = true
        deps.fail()
      }
    } finally {
      sending = false
    }
  }

  return {
    push(text) {
      if (stopped) return
      typed += text
      if (sending || queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        if (!sending && !stopped) void drain()
      })
    },
    stop() {
      stopped = true
      typed = ''
    },
  }
}
