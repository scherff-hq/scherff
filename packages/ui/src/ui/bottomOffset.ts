export function bottomOffset(base: number, inset: string | number): number | string {
  return typeof inset === 'string' ? `calc(${String(base)}px + ${inset})` : base + inset
}
