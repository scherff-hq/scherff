type State = 'text' | 'escape' | 'csi' | 'string' | 'stringEscape'

const TAB = '    '
const STRING_LIMIT = 4096
const C1_CSI = 0x9b
const C1_STRING_STARTS = new Set([0x90, 0x98, 0x9d, 0x9e, 0x9f])
const C1_STRING_END = 0x9c
const BELL = 0x07
const ESCAPE = 0x1b

const isInvisible = (code: number): boolean =>
  code === 0x061c || code === 0x200e || code === 0x200f || (code >= 0x2028 && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff

const isStringIntro = (ch: string): boolean => ']PX^_'.includes(ch)

export class Sanitizer {
  private state: State = 'text'
  private swallowed = 0

  push(input: string): string {
    let out = ''
    for (const ch of input) out += this.step(ch)
    return out
  }

  reset(): void {
    this.state = 'text'
    this.swallowed = 0
  }

  private step(ch: string): string {
    switch (this.state) {
      case 'escape':
        return this.afterEscape(ch)
      case 'csi':
        return this.insideCsi(ch)
      case 'string':
        return this.insideString(ch)
      case 'stringEscape':
        return this.afterStringEscape(ch)
      case 'text':
        return this.plain(ch)
    }
  }

  private plain(ch: string): string {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\n') return ch
    if (ch === '\t') return TAB
    if (code === ESCAPE) {
      this.state = 'escape'
      return ''
    }
    if (code === C1_CSI) {
      this.state = 'csi'
      return ''
    }
    if (C1_STRING_STARTS.has(code)) return this.enterString()
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || isInvisible(code)) return ''
    return ch
  }

  private enterString(): string {
    this.state = 'string'
    this.swallowed = 0
    return ''
  }

  private afterEscape(ch: string): string {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '[') {
      this.state = 'csi'
      return ''
    }
    if (isStringIntro(ch)) return this.enterString()
    if (code >= 0x20 && code <= 0x2f) return ''
    this.state = 'text'
    return ch === '\n' ? ch : ''
  }

  private insideCsi(ch: string): string {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x20 && code <= 0x3f) return ''
    this.state = 'text'
    if (code >= 0x40 && code <= 0x7e) return ''
    return this.plain(ch)
  }

  private insideString(ch: string): string {
    const code = ch.codePointAt(0) ?? 0
    this.swallowed += 1
    if (code === BELL || code === C1_STRING_END) {
      this.state = 'text'
      return ''
    }
    if (code === ESCAPE) {
      this.state = 'stringEscape'
      return ''
    }
    if (ch === '\n' || this.swallowed > STRING_LIMIT) {
      this.state = 'text'
      return ch === '\n' ? ch : ''
    }
    return ''
  }

  private afterStringEscape(ch: string): string {
    this.state = 'text'
    if (ch === '\\') return ''
    this.state = 'escape'
    return this.afterEscape(ch)
  }
}

export function clean(input: string): string {
  return new Sanitizer().push(input)
}
