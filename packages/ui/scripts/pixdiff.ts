import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { CHROME } from './ids'

const root = process.argv[2] ?? ''
const group = process.argv[3] ?? ''
const threshold = Number(process.argv[4] ?? 40)
const oldDir = join(root, 'old', group)
const newDir = join(root, 'new', group)
const names = readdirSync(newDir).filter((name) => name.endsWith('.png') && readdirSync(oldDir).includes(name))
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage()
const uri = (file: string): string => `data:image/png;base64,${readFileSync(file).toString('base64')}`
const rows: { name: string; diff: number; total: number; sameSize: boolean }[] = []
for (const name of names) {
  const result = await page.evaluate(
    async ([a, b, limit]) => {
      const load = (src: string): Promise<HTMLImageElement> =>
        new Promise((resolve) => {
          const image = new Image()
          image.onload = () => {
            resolve(image)
          }
          image.src = src
        })
      const [x, y] = await Promise.all([load(a ?? ''), load(b ?? '')])
      const draw = (image: HTMLImageElement): ImageData => {
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('no canvas')
        context.drawImage(image, 0, 0)
        return context.getImageData(0, 0, image.width, image.height)
      }
      const one = draw(x)
      const two = draw(y)
      const sameSize = one.width === two.width && one.height === two.height
      const width = Math.min(one.width, two.width)
      const height = Math.min(one.height, two.height)
      let diff = 0
      for (let row = 0; row < height; row += 1) {
        for (let col = 0; col < width; col += 1) {
          const p = (row * one.width + col) * 4
          const q = (row * two.width + col) * 4
          const d = Math.max(
            Math.abs((one.data[p] ?? 0) - (two.data[q] ?? 0)),
            Math.abs((one.data[p + 1] ?? 0) - (two.data[q + 1] ?? 0)),
            Math.abs((one.data[p + 2] ?? 0) - (two.data[q + 2] ?? 0)),
          )
          if (d > Number(limit)) diff += 1
        }
      }
      return { diff, total: width * height, sameSize }
    },
    [uri(join(oldDir, name)), uri(join(newDir, name)), String(threshold)],
  )
  rows.push({ name, ...result })
}
await browser.close()
const lines = rows.map(
  (row) => `${row.name} ${String(row.diff)}/${String(row.total)} ${((row.diff / row.total) * 100).toFixed(2)}% ${row.sameSize ? '' : 'SIZE'}`,
)
writeFileSync(join(root, 'compare', `${group}-pixdiff.txt`), lines.join('\n') + '\n')
console.log(lines.join('\n'))
