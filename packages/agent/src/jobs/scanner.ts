import type { JobPatterns } from '@scherff/protocol'
import type { Scanned } from './matcher'

export interface ScanRequest {
  patterns: JobPatterns | undefined
  lines: string[]
  maxLineChars: number
  budgetMs: number
}

export interface LineScanner {
  scan: (request: ScanRequest, graceMs: number) => Promise<Scanned | undefined>
  close: () => void
}

export class WorkerLineScanner implements LineScanner {
  private worker: Worker | undefined
  private queue: Promise<unknown> = Promise.resolve()
  private abort: ((e: Error) => void) | undefined
  private closed = false

  scan(request: ScanRequest, graceMs: number): Promise<Scanned | undefined> {
    const run = this.queue.then(() => this.run(request, graceMs))
    this.queue = run.catch(() => undefined)
    return run
  }

  close(): void {
    this.closed = true
    this.abort?.(new Error('the line scanner is closed'))
    this.discard()
  }

  private run(request: ScanRequest, graceMs: number): Promise<Scanned | undefined> {
    if (this.closed) return Promise.reject(new Error('the line scanner is closed'))
    const worker = this.worker ?? this.spawn()
    return new Promise((resolve, reject) => {
      const settle = (): void => {
        clearTimeout(timer)
        this.abort = undefined
      }
      const timer = setTimeout(() => {
        settle()
        this.discard()
        resolve(undefined)
      }, request.budgetMs + graceMs)
      this.abort = (e) => {
        settle()
        reject(e)
      }
      worker.onmessage = (event: MessageEvent<Scanned>) => {
        settle()
        resolve(event.data)
      }
      worker.onerror = (event) => {
        settle()
        this.discard()
        reject(new Error(event.message))
      }
      worker.postMessage(request)
    })
  }

  private spawn(): Worker {
    const worker = new Worker(new URL('./scan-worker.ts', import.meta.url))
    ;(worker as { unref?: () => void }).unref?.()
    this.worker = worker
    return worker
  }

  private discard(): void {
    this.worker?.terminate()
    this.worker = undefined
  }
}
