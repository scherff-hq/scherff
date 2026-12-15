#!/usr/bin/env bun
import { runCli } from '../src/cli'

function readHidden(): Promise<string> {
  const { stdin, stderr } = process
  if (!stdin.isTTY) return Bun.stdin.text()
  stderr.write('New password: ')
  stdin.setRawMode(true)
  stdin.resume()
  return new Promise((resolve) => {
    let typed = ''
    stdin.on('data', function onData(chunk: Buffer) {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') process.exit(130)
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          stderr.write('\n')
          resolve(typed)
          return
        }
        typed += char === '\u007f' ? '' : char
        if (char === '\u007f') typed = typed.slice(0, -1)
      }
    })
  })
}

const code = await runCli(process.argv.slice(2), process.env, {
  out: (line) => {
    console.log(line)
  },
  err: (line) => {
    console.error(line)
  },
  readStdin: readHidden,
})
process.exit(code)
