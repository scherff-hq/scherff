export interface HttpServer {
  timeout(request: Request, seconds: number): void
}

export async function readBody(request: Pick<Request, 'body' | 'headers'>, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (request.body === null) return new Uint8Array()
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > max) return undefined
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = request.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
  const body = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.byteLength
  }
  return body
}

export async function readCapped(response: Response, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const bytes = await readBody(response, max)
  if (bytes === undefined && response.body?.locked === false) await response.body.cancel().catch(() => undefined)
  return bytes
}

export class Streams {
  private readonly open = new Map<string, number>()

  constructor(private readonly limit: number) {}

  take(machineId: string): (() => void) | undefined {
    const now = this.open.get(machineId) ?? 0
    if (now >= this.limit) return undefined
    this.open.set(machineId, now + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const left = (this.open.get(machineId) ?? 1) - 1
      if (left <= 0) this.open.delete(machineId)
      else this.open.set(machineId, left)
    }
  }
}

export function guarded(body: ReadableStream<Uint8Array>, release: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          release()
          controller.close()
        } else controller.enqueue(value)
      } catch (e) {
        release()
        controller.error(e)
      }
    },
    cancel(reason) {
      release()
      return reader.cancel(reason)
    },
  })
}
