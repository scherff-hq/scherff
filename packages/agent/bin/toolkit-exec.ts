import { runToolkitExec } from '../src/toolkit/exec'

process.exit(await runToolkitExec(process.argv[2], process.env))
