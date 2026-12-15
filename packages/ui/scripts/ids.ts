export const CONTROL = '01J00000000000000000000001'
export const WEB = '01J00000000000000000000002'
export const API = '01J00000000000000000000003'
export const LONG = '01J00000000000000000000004'
export const LAB = '01J00000000000000000000005'
export const CLOSED = '01J00000000000000000000006'
export const GEMINI = '01J00000000000000000000007'
export const GITHUB = '01J00000000000000000000008'

export const BASE_ISO = '2026-12-12T12:30:00.000Z'
export const TIMEZONE = 'Europe/Istanbul'
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

export interface Size {
  width: number
  height: number
}

export const SIZES: Record<number, Size> = {
  1920: { width: 1920, height: 1080 },
  1440: { width: 1440, height: 900 },
  1024: { width: 1024, height: 768 },
  390: { width: 390, height: 844 },
  360: { width: 360, height: 800 },
  320: { width: 320, height: 568 },
}
