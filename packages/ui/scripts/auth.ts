import type { Browser, BrowserContext } from 'playwright-core'

export type SavedState = Awaited<ReturnType<BrowserContext['storageState']>>

export interface LoginArgs {
  login: string | undefined
  home: string | undefined
}

export function loginLink(args: LoginArgs): string {
  if (args.login !== undefined) return args.login
  if (args.home === undefined) throw new Error('pass --login <link> or --home <hub home>')
  const cli = new URL('../../adapter-web/bin/scherff-web.ts', import.meta.url).pathname
  const done = Bun.spawnSync(['bun', cli, 'login-link'], { env: { ...process.env, SCHERFF_HUB_DIR: args.home } })
  return done.stdout.toString().trim()
}

export async function signIn(browser: Browser, args: LoginArgs): Promise<SavedState> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await page.goto(loginLink(args))
  await page.click('button[type=submit]')
  await page.waitForSelector('#tree .trow')
  const state = await context.storageState()
  await context.close()
  return state
}
