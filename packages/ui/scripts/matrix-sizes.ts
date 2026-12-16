export interface Viewport {
  width: number
  height: number
  orientation: 'portrait' | 'landscape'
  font: 1 | 2
}

const PORTRAIT: Record<number, number> = { 320: 640, 360: 800, 390: 844, 768: 1024, 1024: 1366, 1440: 1800, 1920: 2400 }

export const MATRIX_WIDTHS = [320, 360, 390, 768, 1024, 1440, 1920]

export function matrixViewports(): Viewport[] {
  const out: Viewport[] = []
  for (const font of [1, 2] as const) {
    for (const width of MATRIX_WIDTHS) {
      const tall = PORTRAIT[width] ?? width * 2
      const phone = width <= 768
      const portrait = { width: Math.round(width / font), height: Math.round(tall / font) }
      const landscape = phone
        ? { width: Math.round(tall / font), height: Math.round(width / font) }
        : { width: Math.round(width / font), height: Math.round((width * 0.5625) / font) }
      out.push({ ...portrait, orientation: 'portrait', font }, { ...landscape, orientation: 'landscape', font })
    }
  }
  return out
}
