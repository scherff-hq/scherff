import { dayLabel, lexMarkdown, messageTime } from '@scherff/client'

const SAMPLE =
  'Message **one** with `code` and [a link](https://example.com)\n\n- first\n- second\n\n> quote\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst value = 1\n```'
const LOCALES = ['en', 'tr'] as const

if (typeof setTimeout === 'function') {
  setTimeout(() => {
    lexMarkdown(SAMPLE)
    const now = Date.now()
    for (const locale of LOCALES) {
      messageTime(locale, now)
      dayLabel(locale, now - 3 * 86_400_000, now)
      dayLabel(locale, now - 400 * 86_400_000, now)
    }
  }, 0)
}
