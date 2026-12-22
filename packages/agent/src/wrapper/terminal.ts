import { createInterface } from 'node:readline'
import type { PromptIo } from './account-pick'

export interface TerminalPrompt extends PromptIo {
  close: () => void
}

export function terminalPrompt(): TerminalPrompt {
  const rl = createInterface({ input: process.stdin, terminal: false })
  const lines = rl[Symbol.asyncIterator]()
  return {
    write: (text) => process.stderr.write(text),
    readLine: async () => {
      const next = await lines.next()
      return next.done === true ? null : next.value
    },
    close: () => {
      rl.close()
      process.stdin.pause()
    },
  }
}

export function waitForKey(): Promise<void> {
  if (!process.stdin.isTTY) return Promise.resolve()
  process.stdin.setRawMode(true)
  return new Promise((resolve) => {
    process.stdin.once('data', () => {
      process.stdin.setRawMode(false)
      process.stdin.pause()
      resolve()
    })
    process.stdin.resume()
  })
}

export function onSigint(handler: () => void): () => void {
  const wrapped = () => {
    process.stderr.write('\n')
    handler()
  }
  process.on('SIGINT', wrapped)
  return () => process.off('SIGINT', wrapped)
}
