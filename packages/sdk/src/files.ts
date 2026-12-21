export type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to))
}

const MAGIC: { kind: ImageKind; test: (bytes: Uint8Array) => boolean }[] = [
  { kind: 'png', test: (b) => PNG.every((byte, i) => b[i] === byte) },
  { kind: 'jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: 'gif', test: (b) => ascii(b, 0, 4) === 'GIF8' && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61 },
  { kind: 'webp', test: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' },
]

export function sniffImage(bytes: Uint8Array): ImageKind | undefined {
  return MAGIC.find((entry) => entry.test(bytes))?.kind
}

export type MediaKind = 'video' | 'audio'

const PLAYABLE = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'video/quicktime',
  'video/x-m4v',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/ogg',
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/flac',
  'audio/x-flac',
])

export function playableMedia(mime: string): MediaKind | undefined {
  if (!PLAYABLE.has(mime)) return undefined
  return mime.startsWith('video/') ? 'video' : 'audio'
}

export const SEND_FILES_MAX = 30
