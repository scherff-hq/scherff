export interface ControlProc {
  stdout: AsyncIterable<Uint8Array>
  write(text: string): void
  kill(): void
  exited: Promise<unknown>
}

export type SpawnControl = (session: string) => ControlProc

export const DEFAULT_TMUX_COMMAND = ['tmux']

async function sendTo(p: { stdin: { write(text: string): unknown; flush(): unknown }; kill(): void }, text: string): Promise<void> {
  try {
    await p.stdin.write(text)
    await p.stdin.flush()
  } catch {
    p.kill()
  }
}

export function controlSpawner(tmux: string[] = DEFAULT_TMUX_COMMAND): SpawnControl {
  return (session) => {
    const p = Bun.spawn([...tmux, '-C', 'attach-session', '-f', 'ignore-size', '-t', session], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    return {
      stdout: p.stdout,
      write: (text) => {
        void sendTo(p, text)
      },
      kill: () => {
        p.kill()
      },
      exited: p.exited,
    }
  }
}

const OCTAL = (b: number | undefined) => b !== undefined && b >= 0x30 && b <= 0x37

export function unescapeOutput(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length)
  let n = 0
  for (let i = 0; i < data.length; i++) {
    const b = data[i] ?? 0
    const a = data[i + 1]
    const c = data[i + 2]
    const d = data[i + 3]
    if (b !== 0x5c) {
      out[n++] = b
    } else if (a !== undefined && c !== undefined && d !== undefined && OCTAL(a) && OCTAL(c) && OCTAL(d)) {
      out[n++] = ((a - 0x30) << 6) | ((c - 0x30) << 3) | (d - 0x30)
      i += 3
    } else if (a === 0x5c) {
      out[n++] = 0x5c
      i++
    } else {
      out[n++] = b
    }
  }
  return out.subarray(0, n)
}

export const hexArgs = (data: string): string[] => [...new TextEncoder().encode(data)].map((b) => b.toString(16).padStart(2, '0'))
