const ACTIVITY_MAX_CHARS = 200_000

const TRIM_SLACK = 0.25
const NEWLINE = '\r\n'

export interface ActivityListener {
  append(text: string): void
  end(): void
}

export class ActivityLog {
  private text = ''
  private trimmed = false
  private ended = false
  private readonly listeners = new Set<ActivityListener>()

  constructor(private readonly maxChars: number = ACTIVITY_MAX_CHARS) {}

  get over(): boolean {
    return this.ended
  }

  append(text: string): void {
    if (this.ended || text === '') return
    this.text += text
    if (this.text.length > this.maxChars * (1 + TRIM_SLACK)) this.trim()
    for (const listener of [...this.listeners]) listener.append(text)
  }

  snapshot(): string {
    return this.trimmed ? `\x1b[2m…${NEWLINE}\x1b[0m${this.text}` : this.text
  }

  subscribe(listener: ActivityListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  end(): void {
    if (this.ended) return
    this.ended = true
    for (const listener of [...this.listeners]) listener.end()
    this.listeners.clear()
  }

  private trim(): void {
    const kept = this.text.slice(this.text.length - this.maxChars)
    const at = kept.indexOf(NEWLINE)
    this.text = at < 0 ? '' : kept.slice(at + NEWLINE.length)
    this.trimmed = true
  }
}
