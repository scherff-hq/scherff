import type { Exec, ExecResult } from '../../src/index'

export function execOf(handler: (cmd: string[]) => ExecResult): Exec {
  return (cmd) => Promise.resolve(handler(cmd))
}

export const instant = () => Promise.resolve()

export function stepClock() {
  let t = 0
  return {
    now: () => t,
    sleep: (ms: number) => {
      t += ms
      return Promise.resolve()
    },
    time: () => t,
  }
}

export const argv = (calls: string[][], index = 0): string[] => calls[index] ?? []

export async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
  return ''
}

export function nth<T>(items: T[], index = 0): T {
  const item = items[index]
  if (item === undefined) throw new Error(`no item at ${String(index)}`)
  return item
}
