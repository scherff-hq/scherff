import { useLate } from './Loader'

export function usePillShown(down: boolean): boolean {
  const late = useLate(down)
  return down && late
}
