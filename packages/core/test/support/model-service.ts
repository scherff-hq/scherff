export interface Sent {
  url: string
  method: string
  headers: Record<string, string>
  body: Record<string, unknown> | undefined
}

export function service(answer: (sent: Sent) => Response | Promise<Response>) {
  const seen: Sent[] = []
  const stub = ((url: string, init: RequestInit) => {
    const body = init.body === undefined ? undefined : (JSON.parse(new TextDecoder().decode(init.body as Uint8Array)) as Record<string, unknown>)
    const sent = { url, method: init.method ?? '', headers: Object.fromEntries(new Headers(init.headers)), body }
    seen.push(sent)
    return Promise.resolve(answer(sent))
  }) as unknown as typeof fetch
  return { seen, fetch: stub }
}

export const chatAnswer = (choice: Record<string, unknown> = { message: { content: 'hi' }, finish_reason: 'stop' }) =>
  Response.json({ choices: [choice], usage: { prompt_tokens: 3, completion_tokens: 1 } })

export const sse = (body: ReadableStream<Uint8Array> | string) => new Response(body, { headers: { 'content-type': 'text/event-stream' } })

export const post = (body: Record<string, unknown>, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})
