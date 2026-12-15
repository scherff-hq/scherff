export const LIMIT = 4096

const SEPARATOR = '\n\n'
const HIGH_SURROGATE = /[\uD800-\uDBFF]/

function longestPrefix(raw: string, render: (text: string) => string): number {
  let low = 1
  let high = raw.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (render(raw.slice(0, mid)).length <= LIMIT) low = mid
    else high = mid - 1
  }
  return HIGH_SURROGATE.test(raw.charAt(low - 1)) && low > 1 ? low - 1 : low
}

function cutPoint(raw: string, prefix: number): number {
  const window = raw.slice(0, prefix)
  const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '))
  return cut >= prefix / 2 ? cut : prefix
}

export function fit(raw: string, render: (text: string) => string): string[] {
  const out: string[] = []
  let rest = raw
  while (rest.length > 0) {
    if (render(rest).length <= LIMIT || rest.length <= 1) {
      out.push(render(rest))
      break
    }
    const cut = cutPoint(rest, longestPrefix(rest, render))
    out.push(render(rest.slice(0, cut)))
    rest = rest.slice(cut).replace(/^[\n ]/, '')
  }
  return out
}

export function pack(units: string[]): string[] {
  const chunks: string[] = []
  let current = ''
  for (const unit of units) {
    if (current !== '' && current.length + SEPARATOR.length + unit.length <= LIMIT) current += SEPARATOR + unit
    else {
      if (current !== '') chunks.push(current)
      current = unit
    }
  }
  if (current !== '') chunks.push(current)
  return chunks
}
