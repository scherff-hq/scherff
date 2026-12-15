import type { SocketFactory } from '@scherff/client'

export type RawMessage =
  { type: 'Text'; data: string } | { type: 'Binary' | 'Ping' | 'Pong'; data: number[] } | { type: 'Close'; data: { code: number; reason: string } | null }

export interface RawSocket {
  addListener(listener: (message: RawMessage) => void): unknown
  disconnect(): Promise<void>
}

export type Connect = (url: string, config: { headers: Record<string, string> }) => Promise<RawSocket>

const ABNORMAL_CLOSE = 1006

export function bearerSocketFactory(connect: Connect, token: string): SocketFactory {
  return (url, handlers) => {
    let socket: RawSocket | undefined
    let closed = false
    const finish = (code: number): void => {
      if (closed) return
      closed = true
      handlers.close(code)
    }
    connect(url, { headers: { authorization: `Bearer ${token}` } }).then(
      (opened) => {
        socket = opened
        if (closed) {
          void opened.disconnect()
          return
        }
        opened.addListener((message) => {
          if (message.type === 'Text') handlers.message(message.data)
          else if (message.type === 'Close') finish(message.data?.code ?? ABNORMAL_CLOSE)
        })
        handlers.open()
      },
      () => {
        finish(ABNORMAL_CLOSE)
      },
    )
    return {
      close: () => {
        closed = true
        void socket?.disconnect()
      },
    }
  }
}
