export function shifted(before: number, next: number, scrollTop: number): number | undefined {
  if (before <= 0 || next === before) return undefined
  return Math.max(0, scrollTop + before - next)
}
