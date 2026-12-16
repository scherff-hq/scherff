import { runHook } from '../src/local/hook-client'

const out = await Bun.stdin
  .text()
  .then((stdin) => runHook(stdin, { env: process.env, pid: process.ppid, ...(process.argv[2] === undefined ? {} : { token: process.argv[2] }) }))
  .catch(() => '')
if (out !== '') process.stdout.write(out)
process.exit(0)
