import { encode } from 'uqr'

export const QUIET_ZONE = 4

export interface QrShape {
  path: string
  full: number
}

function runs(matrix: boolean[][]): string {
  const parts: string[] = []
  matrix.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (row[x] !== true) {
        x += 1
        continue
      }
      const start = x
      while (row[x] === true) x += 1
      parts.push(`M${String(start)} ${String(y)}h${String(x - start)}v1h-${String(x - start)}z`)
    }
  })
  return parts.join('')
}

export function qrShape(text: string): QrShape {
  const { data, size } = encode(text, { ecc: 'M', border: 0 })
  return { path: runs(data), full: size + QUIET_ZONE * 2 }
}
