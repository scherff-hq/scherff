import type { ScanRequest } from './scanner'
import { compilePatterns, scanLines } from './matcher'

self.onmessage = (event: MessageEvent<ScanRequest>) => {
  const { patterns, lines, maxLineChars, budgetMs } = event.data
  const matcher = compilePatterns(patterns)
  if ('invalid' in matcher) {
    postMessage({ done: 0, fail: 0, diff: 0, processed: lines.length })
    return
  }
  const end = performance.now() + budgetMs
  postMessage(scanLines(matcher, lines, { maxLineChars, outOfTime: () => performance.now() >= end }))
}
