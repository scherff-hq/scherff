export interface ScreenSize {
  cols: number
  rows: number
}

export interface Screen {
  write(data: string, done?: () => void): void
  reset(): void
  resize(cols: number, rows: number): void
  fit(width: number, height?: number): void
  reflow(width: number, height: number): void
  onData(listener: (data: string) => void): void
  applicationCursor(): boolean
  focus(): void
  freeze(): void
  dispose(): void
}

export type ScreenFactory = (size: ScreenSize) => Promise<Screen>

export interface ScreenSlot {
  create: ScreenFactory
  width(): number
  height(): number
  scrollEnd(): void
}
