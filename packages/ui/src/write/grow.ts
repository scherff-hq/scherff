export const FIELD_MIN_HEIGHT = 39.6

export interface Growth {
  baseline: number
  height: number
}

export function grown(previous: Growth | undefined, content: number, max: number): Growth {
  const baseline = previous === undefined ? content : Math.min(previous.baseline, content)
  return { baseline, height: Math.min(max, Math.max(FIELD_MIN_HEIGHT, FIELD_MIN_HEIGHT + content - baseline)) }
}
