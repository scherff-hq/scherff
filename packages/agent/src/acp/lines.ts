export class LineBuffer {
  private readonly decoder = new TextDecoder()
  private rest = ''
  private discarding = false

  constructor(
    private readonly maxPending?: number,
    private readonly onDrop?: (length: number) => void,
  ) {}

  push(chunk: Uint8Array): string[] {
    const text = this.skipDiscarded(this.decoder.decode(chunk, { stream: true }))
    this.rest += text
    const lines = this.rest.split('\n')
    this.rest = lines.pop() ?? ''
    const out = this.onDrop === undefined ? lines.map((line) => line.replace(/\r$/, '')) : lines.flatMap((line) => this.kept(line))
    const limit = this.maxPending
    if (limit !== undefined && this.rest.length > limit) this.overflow(limit, out)
    return out.filter((line) => line !== '')
  }

  flush(): string[] {
    const tail = (this.rest + this.decoder.decode()).replace(/\r$/, '')
    this.rest = ''
    return tail === '' || this.discarding ? [] : [tail]
  }

  private skipDiscarded(text: string): string {
    if (!this.discarding) return text
    const newline = text.indexOf('\n')
    if (newline === -1) return ''
    this.discarding = false
    return text.slice(newline + 1)
  }

  private kept(line: string): string[] {
    const limit = this.maxPending
    if (limit === undefined || line.length <= limit) return [line.replace(/\r$/, '')]
    this.onDrop?.(line.length)
    return []
  }

  private overflow(limit: number, out: string[]): void {
    if (this.onDrop !== undefined) {
      this.onDrop(this.rest.length)
      this.rest = ''
      this.discarding = true
      return
    }
    while (this.rest.length > limit) {
      out.push(this.rest.slice(0, limit))
      this.rest = this.rest.slice(limit)
    }
  }
}
