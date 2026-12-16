export interface TerminalControl {
  current: () => string | undefined
  open: (conversationId: string) => void
  close: () => void
  watch: (listener: () => void) => () => void
}

export function createTerminalControl(): TerminalControl {
  let current: string | undefined
  const watchers = new Set<() => void>()
  const change = (next: string | undefined): void => {
    if (next === current) return
    current = next
    for (const listener of [...watchers]) listener()
  }
  return {
    current: () => current,
    open: (conversationId) => {
      if (current === undefined) change(conversationId)
    },
    close: () => {
      change(undefined)
    },
    watch: (listener) => {
      watchers.add(listener)
      return () => {
        watchers.delete(listener)
      }
    },
  }
}
