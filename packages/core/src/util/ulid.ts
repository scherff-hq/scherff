import type { Ulid } from '@scherff/sdk'

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const RANDOM_BYTES = 10
const TIME_CHARS = 10

let lastTime = -1
let lastRandom = new Uint8Array(RANDOM_BYTES)

function increment(bytes: Uint8Array): boolean {
  for (let i = bytes.length - 1; i >= 0; i--) {
    const next = (bytes[i] ?? 0) + 1
    if (next < 256) {
      bytes[i] = next
      return true
    }
    bytes[i] = 0
  }
  return false
}

function encodeTime(time: number): string {
  let rest = time
  let out = ''
  for (let i = 0; i < TIME_CHARS; i++) {
    out = ALPHABET.charAt(rest % 32) + out
    rest = Math.floor(rest / 32)
  }
  return out
}

function encodeRandom(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET.charAt((value >> (bits - 5)) & 31)
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  return out
}

export function newUlid(now: number): Ulid {
  let time = Math.max(Math.floor(now), lastTime)
  if (time === lastTime) {
    if (!increment(lastRandom)) {
      time += 1
      lastRandom = crypto.getRandomValues(new Uint8Array(RANDOM_BYTES))
    }
  } else {
    lastRandom = crypto.getRandomValues(new Uint8Array(RANDOM_BYTES))
  }
  lastTime = time
  return encodeTime(time) + encodeRandom(lastRandom)
}
