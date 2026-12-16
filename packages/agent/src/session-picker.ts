import { runPicker, type ListingTable } from './session-list'

export function terminalPicker(table: ListingTable): Promise<number> {
  return runPicker(table, {
    write: (text) => process.stdout.write(text),
    warn: (text) => process.stderr.write(`${text}\n`),
    setRaw: (on) => {
      if (process.stdin.isTTY) process.stdin.setRawMode(on)
      if (on) process.stdin.resume()
      else process.stdin.pause()
    },
    onKey: (handler) => {
      process.stdin.on('data', (chunk: Buffer) => {
        handler(chunk.toString())
      })
    },
    attach: (name) => {
      const cmd = process.env.TMUX ? ['tmux', 'switch-client', '-t', name] : ['tmux', 'attach', '-t', name]
      return Bun.spawnSync(cmd, { stdin: 'inherit', stdout: 'inherit', stderr: 'inherit' }).exitCode
    },
  })
}
