export const MAX_BATCH_BYTES = 900 * 1024

export const byteSize = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8')

export function chunkItems<T>(items: T[], maxCount: number, maxBytes: number, baseBytes: number): T[][] {
  const chunks: T[][] = []
  let current: T[] = []
  let size = baseBytes
  for (const item of items) {
    const bytes = byteSize(item)
    if (current.length > 0 && (current.length >= maxCount || size + bytes + 1 > maxBytes)) {
      chunks.push(current)
      current = []
      size = baseBytes
    }
    size += bytes + (current.length > 0 ? 1 : 0)
    current.push(item)
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}
