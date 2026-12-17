import type { FileKind } from './kind'

export const canInline: (kind: FileKind) => boolean = () => false

export function InlineMedia(): null {
  return null
}
