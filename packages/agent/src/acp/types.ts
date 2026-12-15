import { z } from 'zod'

interface AcpSink {
  write(text: string): void
  end(): void
}

export interface AcpChild {
  pid: number
  stdin: AcpSink
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  exited: Promise<number>
  kill(signal: 'SIGTERM' | 'SIGKILL'): void
}

export interface SpawnOptions {
  cwd?: string
  env?: Record<string, string>
}

export type SpawnChild = (cmd: string[], options: SpawnOptions) => AcpChild

const rpcErrorSchema = z.object({ code: z.number(), message: z.string(), data: z.unknown().optional() })

export const rpcMessageSchema = z
  .object({
    id: z.union([z.number(), z.string()]).optional(),
    method: z.string().optional(),
    params: z.unknown().optional(),
    result: z.unknown().optional(),
    error: rpcErrorSchema.optional(),
  })
  .refine((m) => m.method !== undefined || (m.id !== undefined && (m.result !== undefined || m.error !== undefined)), {
    error: 'not a json-rpc message',
  })

export type RpcMessage = z.infer<typeof rpcMessageSchema>

export interface ExitInfo {
  code: number
  stderr: string[]
}

export type NotificationHandler = (method: string, params: unknown) => void
export type RequestHandler = (method: string, params: unknown) => Promise<unknown>
export type ExitHandler = (info: ExitInfo) => void

export const RPC_METHOD_NOT_FOUND = -32601
export const RPC_INTERNAL_ERROR = -32603
