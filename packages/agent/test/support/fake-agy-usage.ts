import { appendFileSync } from 'node:fs'

const homeFile = process.env.FAKE_AGY_HOME_FILE
if (homeFile !== undefined) appendFileSync(homeFile, `${process.env.HOME ?? ''}\n`)

if (process.env.FAKE_AGY_LOGGED_OUT === '1') {
  process.stdout.write('Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.\n')
  process.exit(1)
}
process.stdout.write(process.env.FAKE_AGY_USAGE ?? '')
