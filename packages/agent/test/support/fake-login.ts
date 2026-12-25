import { createInterface } from 'node:readline'

interface Script {
  code?: string
  noUrl?: boolean
  hang?: boolean
  exitOnCode?: boolean
  echoCodeInError?: boolean
  silent?: boolean
  urlDelayMs?: number
  methodDialog?: boolean
  retryOnWrong?: boolean
  placeholder?: boolean
  exitAfterResult?: boolean
  email?: string
  device?: boolean
}

const script = JSON.parse(process.env.FAKE_LOGIN ?? '{}') as Script
const expected = script.code ?? 'GOOD-CODE'

const say = (text: string): void => {
  process.stdout.write(text)
}

const forever = (): Promise<void> => Bun.sleep(600_000)

const reader = createInterface({ input: process.stdin })
const lines: string[] = []
const waiting: ((text: string) => void)[] = []
reader.on('line', (text) => {
  const next = waiting.shift()
  if (next === undefined) lines.push(text)
  else next(text)
})

const nextLine = (): Promise<string> => {
  const queued = lines.shift()
  return queued === undefined ? new Promise<string>((resolve) => waiting.push(resolve)) : Promise.resolve(queued)
}

const URL_LINE = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=fake&redirect_uri=https%3A%2F%2Fcodeassist.google.com%2Fauthcode&state=s1'

if (script.device) {
  say('1. Open this link\n   https://auth.example.com/device\n\n')
  await Bun.sleep(100)
  say('2. Enter this one-time code\n   ABCD-12345\n')
  await Bun.sleep(300)
  say(`Codex login finished for ${script.email ?? 'nobody'}\n`)
  await forever()
}

if (script.methodDialog) {
  say('How would you like to authenticate for this project?\n\n')
  say('● 1. Sign in with Google\n  2. Use Gemini API key\n\n(Use Enter to select)\n\n')
  say('Terms of Service: https://geminicli.com/docs/resources/tos-privacy/\n')
  await nextLine()
}

if (script.noUrl) {
  say('Starting the login helper...\n')
  await forever()
}

if (script.urlDelayMs !== undefined) await Bun.sleep(script.urlDelayMs)

say('Please visit the following URL to authorize the application:\n\n')
say(`${URL_LINE}\n\n`)

if (script.hang) await forever()

say('Enter the authorization code: ')

const line = await nextLine()

if (script.exitOnCode) process.exit(3)

if (script.silent) await forever()

if (line.trim() === expected) {
  say(script.placeholder ? '\n  Type your message or @path/to/file\n' : '\nAuthentication successful.\n')
  if (script.email !== undefined) say(`Logged in as ${script.email}.\n`)
} else if (script.retryOnWrong) {
  say('\nFailed to authenticate with authorization code:invalid_grant\n')
  say('Failed to authenticate with user code. Retrying...\n\n')
  say(`${URL_LINE}\n\nEnter the authorization code: `)
} else say(`\nError: invalid authorization code${script.echoCodeInError === true ? `: ${line.trim()}` : ''}\n`)

if (script.exitAfterResult) process.exit(0)

await forever()
